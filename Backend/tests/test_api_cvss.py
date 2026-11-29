import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main
from app.database import Base, get_db

V3_CRITICAL = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"


def _finding(cvss_score, cvss_vector, severity):
    return {"id": f"GHSA-{severity.lower()}", "summary": "bad", "severity": severity,
            "fixed_versions": ["9.9.9"], "aliases": [],
            "cvss_score": cvss_score, "cvss_vector": cvss_vector}


@pytest.fixture()
def make_client(monkeypatch):
    """Builds a test client whose fake OSV lookup returns the given findings for every package."""

    def build(findings):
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
                {"name": d["name"], "version": d["version"], "spec": d["spec"], "dev": d["dev"],
                 "status": "vulnerable" if findings else "ok", "vulnerabilities": findings}
                for d in deps
            ]

        async def fake_enrich(deps):
            return {}

        monkeypatch.setattr(main, "check_all_dependencies", fake_check)
        monkeypatch.setattr(main, "enrich_dependencies", fake_enrich)
        main.app.dependency_overrides[get_db] = override_db
        return TestClient(main.app)

    yield build
    main.app.dependency_overrides.clear()


def _scan(client):
    body = b'{"dependencies": {"lodash": "4.17.15"}}'
    r = client.post("/scan", files={"file": ("package.json", body, "application/json")})
    assert r.status_code == 200
    return r.json()


def test_scan_returns_cvss_per_finding_and_max(make_client):
    client = make_client([
        _finding(9.8, V3_CRITICAL, "CRITICAL"),
        _finding(5.3, "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N", "MEDIUM"),
    ])
    data = _scan(client)
    assert data["max_cvss"] == 9.8
    top = max(data["findings"], key=lambda f: f["cvss_score"])
    assert top["cvss_vector"] == V3_CRITICAL
    assert top["cvss_version"] == "3.1"
    assert data["severity_counts"]["critical"] == 1

    saved = client.get(f"/scans/{data['id']}").json()
    assert saved["max_cvss"] == 9.8
    assert client.get("/scans").json()[0]["max_cvss"] == 9.8


def test_scan_without_cvss_vectors_has_no_max(make_client):
    client = make_client([_finding(None, None, "HIGH")])
    data = _scan(client)
    assert data["max_cvss"] is None
    assert data["findings"][0]["cvss_score"] is None
    assert data["findings"][0]["cvss_version"] is None


def test_clean_scan_has_no_max(make_client):
    data = _scan(make_client([]))
    assert data["max_cvss"] is None
    assert data["findings"] == []


def test_old_database_gets_cvss_columns(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as conn:  # findings table as created before CVSS existed
        conn.execute(text(
            "CREATE TABLE findings (id INTEGER PRIMARY KEY, scan_id INTEGER, package VARCHAR(255), "
            "version VARCHAR(64), vuln_id VARCHAR(64), summary TEXT, severity VARCHAR(16), "
            "fixed_versions VARCHAR(255), aliases VARCHAR(255))"
        ))
        conn.execute(text("INSERT INTO findings (id, package) VALUES (1, 'lodash')"))
    monkeypatch.setattr(main, "engine", engine)

    main._add_missing_columns()
    main._add_missing_columns()  # running again must be harmless

    columns = {c["name"] for c in inspect(engine).get_columns("findings")}
    assert {"cvss_score", "cvss_vector"} <= columns
    with engine.connect() as conn:
        assert conn.execute(text("SELECT package, cvss_score FROM findings")).one() == ("lodash", None)
