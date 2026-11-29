import asyncio
import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from app.database import Base, engine, get_db
from app.models import Finding, Scan, ScanDependency, ScanGraph
from app.services.graph import build_graph
from app.services.parser import parse_package_json, parse_package_json_content
from app.services.registry import enrich_dependencies
from app.services.vuln_checker import SEVERITY_ORDER, check_all_dependencies

logger = logging.getLogger("patchwatch")

BASE_DIR = Path(__file__).resolve().parent.parent  # the backend/ folder
SAMPLE_FILE = BASE_DIR / "sample_package.json"
MAX_UPLOAD_BYTES = 1_000_000


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)  # creates tables on first run
    _add_missing_columns()
    yield


def _add_missing_columns():
    """create_all() doesn't add columns to existing tables, so add the CVSS ones
    to databases created by an earlier version (old findings keep NULL)."""
    existing = {c["name"] for c in inspect(engine).get_columns("findings")}
    with engine.begin() as conn:
        if "cvss_score" not in existing:
            conn.execute(text("ALTER TABLE findings ADD COLUMN cvss_score FLOAT"))
        if "cvss_vector" not in existing:
            conn.execute(text("ALTER TABLE findings ADD COLUMN cvss_vector VARCHAR(255)"))


app = FastAPI(
    title="PatchWatch API",
    description="Software Dependency Risk Dashboard",
    version="0.2.0",
    lifespan=lifespan,
)

# Lets the HTML/JS frontend (opened from file:// or another port) call this API.
# Fine for development; restrict origins before any real deployment.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def serialize_scan(scan: Scan, include_findings: bool = True) -> dict:
    data = {
        "id": scan.id,
        "filename": scan.filename,
        "created_at": scan.created_at.isoformat(),
        "total_deps": scan.total_deps,
        "skipped_deps": scan.skipped_deps,
        "vulnerable_deps": scan.vulnerable_deps,
        "severity_counts": {
            "critical": scan.critical,
            "high": scan.high,
            "medium": scan.medium,
            "low": scan.low,
        },
        # Highest CVSS base score among the findings (None if none had a CVSS vector).
        "max_cvss": max(
            (f.cvss_score for f in scan.findings if f.cvss_score is not None), default=None
        ),
    }
    deps = scan.dependencies
    # `enriched` is False for scans saved before dependency health data existed.
    data["enriched"] = bool(deps)
    data["outdated_deps"] = sum(1 for d in deps if d.update_type in ("patch", "minor", "major"))
    # A package we couldn't look up at all isn't a license warning - it's "not checked".
    data["license_warnings"] = sum(
        1 for d in deps if not d.registry_error and d.license_status in ("review", "unknown")
    )
    data["registry_failed"] = sum(1 for d in deps if d.registry_error)
    if include_findings:
        data["dependencies"] = [
            {
                "name": d.name,
                "spec": d.spec,
                "version": d.version,
                "dev": d.dev,
                "latest_version": d.latest_version,
                "update_type": d.update_type,
                "license": d.license,
                "license_status": d.license_status,
                "registry_error": d.registry_error,
            }
            for d in deps
        ]
        data["graph"] = json.loads(scan.graph.data) if scan.graph else None
        data["findings"] = [
            {
                "package": f.package,
                "version": f.version,
                "id": f.vuln_id,
                "summary": f.summary,
                "severity": f.severity,
                "fixed_versions": [v for v in f.fixed_versions.split(",") if v],
                "aliases": [a for a in f.aliases.split(",") if a],
                "cvss_score": f.cvss_score,
                "cvss_vector": f.cvss_vector,
                "cvss_version": _cvss_version(f.cvss_vector),
            }
            for f in scan.findings
        ]
    return data


async def _safe_enrich(dependencies: list[dict]) -> dict:
    """Registry data is a bonus: if it fails entirely, the scan still completes."""
    try:
        return await enrich_dependencies(dependencies)
    except Exception:  # noqa: BLE001 - deliberately broad, see docstring
        logger.exception("npm registry enrichment failed; continuing without it")
        return {}


def _cvss_version(vector: str | None) -> str | None:
    """'CVSS:3.1/AV:N/...' -> '3.1'."""
    if not vector or not vector.startswith("CVSS:"):
        return None
    return vector.split("/", 1)[0].split(":", 1)[1]


def _highest_severity(vulns: list[dict]) -> str | None:
    ranked = [v["severity"] for v in vulns if v["severity"] in SEVERITY_ORDER and v["severity"] != "UNKNOWN"]
    return max(ranked, key=SEVERITY_ORDER.index).lower() if ranked else None


@app.get("/")
def root():
    return {"message": "PatchWatch API is running"}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/api/scan")
def scan_sample():
    """Parser-only sanity check using the bundled sample_package.json."""
    try:
        dependencies = parse_package_json(str(SAMPLE_FILE))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="sample_package.json not found")
    return {"count": len(dependencies), "dependencies": dependencies}


@app.post("/scan")
async def scan_upload(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Upload package.json -> parse -> check OSV.dev -> save to DB -> return result."""
    if not (file.filename or "").endswith(".json"):
        raise HTTPException(status_code=400, detail="File must be a .json file")

    raw = await file.read()
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File too large (max 1 MB)")

    try:
        dependencies = parse_package_json_content(raw.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid package.json")

    # Vulnerability lookup (OSV) and health lookup (npm registry) are independent: run together.
    results, enrichment = await asyncio.gather(
        check_all_dependencies(dependencies), _safe_enrich(dependencies)
    )

    scan = Scan(
        filename=file.filename, total_deps=len(results),
        skipped_deps=0, vulnerable_deps=0, critical=0, high=0, medium=0, low=0,
    )
    counts = {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0, "LOW": 0}

    for r in results:
        if r["status"] == "skipped":
            scan.skipped_deps += 1
        if r["status"] == "vulnerable":
            scan.vulnerable_deps += 1
        for v in r["vulnerabilities"]:
            if v["severity"] in counts:
                counts[v["severity"]] += 1
            scan.findings.append(
                Finding(
                    package=r["name"],
                    version=r["version"],
                    vuln_id=v["id"],
                    summary=v["summary"],
                    severity=v["severity"],
                    fixed_versions=",".join(v["fixed_versions"]),
                    aliases=",".join(v["aliases"]),
                    cvss_score=v.get("cvss_score"),
                    cvss_vector=v.get("cvss_vector"),
                )
            )

    graph_rows = []
    for r in results:
        e = enrichment.get(r["name"]) or {}
        scan.dependencies.append(
            ScanDependency(
                name=r["name"],
                spec=str(r.get("spec") or ""),
                version=r["version"],
                dev=bool(r.get("dev")),
                latest_version=e.get("latest_version"),
                update_type=e.get("update_type", "unknown"),
                license=e.get("license"),
                license_status=e.get("license_status", "unknown"),
                registry_error=(e.get("error") or ("Registry data unavailable" if not e else None)),
            )
        )
        graph_rows.append(
            {
                "name": r["name"],
                "version": r["version"],
                "spec": r.get("spec"),
                "dev": r.get("dev"),
                "update_type": e.get("update_type"),
                "license_status": e.get("license_status"),
                "vulnerable": r["status"] == "vulnerable",
                "highest_severity": _highest_severity(r["vulnerabilities"]),
                "children": e.get("children") or {},
            }
        )
    scan.graph = ScanGraph(data=json.dumps(build_graph(graph_rows)))

    scan.critical, scan.high = counts["CRITICAL"], counts["HIGH"]
    scan.medium, scan.low = counts["MEDIUM"], counts["LOW"]

    db.add(scan)
    db.commit()
    db.refresh(scan)

    out = serialize_scan(scan)
    out["errors"] = [
        {"package": r["name"], "error": r["error"]}
        for r in results
        if r["status"] in ("error", "skipped")
    ]
    logger.info(
        "scan %s done: %d deps, %d vulnerable, %d registry lookups failed",
        scan.id, scan.total_deps, scan.vulnerable_deps, out["registry_failed"],
    )
    return out


@app.get("/scans")
def list_scans(db: Session = Depends(get_db)):
    scans = db.scalars(select(Scan).order_by(Scan.id.desc())).all()
    return [serialize_scan(s, include_findings=False) for s in scans]


@app.get("/scans/{scan_id}")
def get_scan(scan_id: int, db: Session = Depends(get_db)):
    scan = db.get(Scan, scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found")
    return serialize_scan(scan)


@app.delete("/scans/{scan_id}")
def delete_scan(scan_id: int, db: Session = Depends(get_db)):
    scan = db.get(Scan, scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Scan not found")
    db.delete(scan)
    db.commit()
    return {"deleted": scan_id}


@app.get("/stats")
def stats(db: Session = Depends(get_db)):
    """Numbers for the dashboard cards, taken from the latest scan."""
    latest = db.scalars(select(Scan).order_by(Scan.id.desc())).first()
    if not latest:
        return {"has_data": False}
    return {"has_data": True, **serialize_scan(latest, include_findings=False)}
