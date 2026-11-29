import asyncio

import httpx
from cvss import CVSS3, CVSS4

OSV_API_URL = "https://api.osv.dev/v1/query"
SEVERITY_ORDER = ["UNKNOWN", "LOW", "MEDIUM", "HIGH", "CRITICAL"]
MAX_CONCURRENT = 10


def _cvss(vuln: dict) -> dict | None:
    """Official CVSS base score (FIRST.org spec) computed from the advisory's vector.

    OSV lists vectors under `severity` (and sometimes per `affected` entry).
    CVSS v3.x is preferred because it's the most widely reported; v4.0 is used
    when it's the only vector available.
    """
    entries = list(vuln.get("severity") or [])
    for affected in vuln.get("affected", []):
        entries += affected.get("severity") or []
    vectors = {e.get("type"): e.get("score") for e in entries if e.get("score")}
    for kind, parser in (("CVSS_V3", CVSS3), ("CVSS_V4", CVSS4)):
        vector = vectors.get(kind)
        if not vector:
            continue
        try:
            score = float(parser(vector).base_score)
        except Exception:  # noqa: BLE001 - malformed vector: try the next one
            continue
        return {"score": round(score, 1), "vector": vector}
    return None


def cvss_rating(score: float) -> str:
    """CVSS qualitative severity rating scale (v3.1/v4.0 spec)."""
    if score >= 9.0:
        return "CRITICAL"
    if score >= 7.0:
        return "HIGH"
    if score >= 4.0:
        return "MEDIUM"
    if score > 0:
        return "LOW"
    return "UNKNOWN"


def _severity(vuln: dict, cvss: dict | None = None) -> str:
    """Rating from the CVSS score (standard qualitative scale) when the advisory has
    a CVSS vector; otherwise GitHub's plain label in database_specific.severity."""
    if cvss and cvss["score"] > 0:
        return cvss_rating(cvss["score"])
    label = str(vuln.get("database_specific", {}).get("severity", "")).upper()
    if label == "MODERATE":
        label = "MEDIUM"
    return label if label in SEVERITY_ORDER else "UNKNOWN"


def _fixed_versions(vuln: dict, package: str) -> list[str]:
    fixed = set()
    for affected in vuln.get("affected", []):
        if affected.get("package", {}).get("name") != package:
            continue
        for rng in affected.get("ranges", []):
            for event in rng.get("events", []):
                if "fixed" in event:
                    fixed.add(event["fixed"])
    return sorted(fixed)


async def _check_one(client: httpx.AsyncClient, sem: asyncio.Semaphore, dep: dict) -> dict:
    name, version = dep["name"], dep["version"]
    base = {"name": name, "version": version, "spec": dep.get("spec"), "dev": dep.get("dev", False)}

    if not version:
        return {**base, "status": "skipped", "vulnerabilities": [],
                "error": "Version could not be resolved (e.g. '*', 'latest', git URL)"}

    payload = {"version": version, "package": {"name": name, "ecosystem": "npm"}}
    async with sem:
        try:
            resp = await client.post(OSV_API_URL, json=payload)
            resp.raise_for_status()
            vulns = resp.json().get("vulns", [])
        except httpx.HTTPError as e:
            return {**base, "status": "error", "vulnerabilities": [],
                    "error": f"OSV query failed: {e}"}

    findings = []
    for v in vulns:
        cvss = _cvss(v)
        findings.append({
            "id": v.get("id"),
            "summary": v.get("summary") or "No summary available",
            "severity": _severity(v, cvss),
            "fixed_versions": _fixed_versions(v, name),
            "aliases": v.get("aliases", []),
            "cvss_score": cvss["score"] if cvss else None,
            "cvss_vector": cvss["vector"] if cvss else None,
        })
    return {**base, "status": "vulnerable" if findings else "ok", "vulnerabilities": findings}


async def check_all_dependencies(dependencies: list[dict]) -> list[dict]:
    """Check every dependency against OSV.dev concurrently."""
    sem = asyncio.Semaphore(MAX_CONCURRENT)
    async with httpx.AsyncClient(timeout=15.0) as client:
        return await asyncio.gather(*(_check_one(client, sem, d) for d in dependencies))
