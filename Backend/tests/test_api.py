import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main
from app.database import Base, get_db


@pytest.fixture()
def client(monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)

    def override_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    async def fake_check(deps):
        return [
            {
                "name": d["name"], "version": d["version"], "spec": d["spec"], "dev": d["dev"],
                "status": "vulnerable",
                "vulnerabilities": [{"id": "GHSA-test", "summary": "bad", "severity": "HIGH",
                                     "fixed_versions": ["9.9.9"], "aliases": ["CVE-0000-0001"]}],
            }
            for d in deps
        ]

    async def fake_enrich(deps):
        return {
            d["name"]: {
                "latest_version": "5.0.0", "update_type": "major", "license": "GPL-3.0",
                "license_status": "review", "children": {"child-pkg": "^1.0.0"}, "error": None,
            }
            for d in deps
        }

    monkeypatch.setattr(main, "check_all_dependencies", fake_check)
    monkeypatch.setattr(main, "enrich_dependencies", fake_enrich)
    main.app.dependency_overrides[get_db] = override_db
    yield TestClient(main.app)
    main.app.dependency_overrides.clear()


def test_scan_saves_and_lists(client):
    body = b'{"dependencies": {"lodash": "4.17.15"}}'
    r = client.post("/scan", files={"file": ("package.json", body, "application/json")})
    assert r.status_code == 200
    assert r.json()["severity_counts"]["high"] == 1

    assert len(client.get("/scans").json()) == 1
    assert client.get("/scans/1").json()["findings"][0]["fixed_versions"] == ["9.9.9"]
    assert client.get("/stats").json()["vulnerable_deps"] == 1
    assert client.delete("/scans/1").status_code == 200
    assert client.get("/scans/1").status_code == 404


def test_bad_json_rejected(client):
    r = client.post("/scan", files={"file": ("package.json", b"not json", "application/json")})
    assert r.status_code == 400


def test_scan_returns_dependency_health_and_graph(client):
    body = b'{"dependencies": {"lodash": "4.17.15"}, "devDependencies": {"jest": "29.0.0"}}'
    out = client.post("/scan", files={"file": ("any-name.json", body, "application/json")}).json()

    assert out["enriched"] is True
    assert out["outdated_deps"] == 2
    assert out["license_warnings"] == 2
    assert out["registry_failed"] == 0

    lodash = next(d for d in out["dependencies"] if d["name"] == "lodash")
    assert lodash["latest_version"] == "5.0.0"
    assert lodash["update_type"] == "major"
    assert lodash["license"] == "GPL-3.0" and lodash["license_status"] == "review"
    assert next(d for d in out["dependencies"] if d["name"] == "jest")["dev"] is True

    nodes = {n["id"]: n for n in out["graph"]["nodes"]}
    assert nodes["lodash"]["kind"] == "direct" and nodes["lodash"]["vulnerable"] is True
    assert nodes["lodash"]["severity"] == "high"
    assert nodes["child-pkg"]["kind"] == "transitive"
    assert {"source": "lodash", "target": "child-pkg"} in out["graph"]["edges"]

    # Same data comes back when the scan is fetched later.
    again = client.get(f"/scans/{out['id']}").json()
    assert again["graph"] == out["graph"]
    assert len(again["dependencies"]) == 2


def test_scan_survives_registry_outage(client, monkeypatch):
    from app import main

    async def broken(deps):
        raise RuntimeError("registry exploded")

    monkeypatch.setattr(main, "enrich_dependencies", broken)
    r = client.post("/scan", files={"file": ("package.json", b'{"dependencies": {"a": "1.0.0"}}', "application/json")})
    assert r.status_code == 200
    out = r.json()
    assert out["registry_failed"] == 1
    assert out["dependencies"][0]["update_type"] == "unknown"
    assert out["dependencies"][0]["license_status"] == "unknown"
    assert out["severity_counts"]["high"] == 1  # vulnerability data is unaffected
