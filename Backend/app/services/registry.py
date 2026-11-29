"""npm registry lookups: latest version, license and a package's own dependencies.

Every failure is captured per package (`error` field) - a registry outage or an
unknown package must never fail the whole scan.
"""

import asyncio
import logging
from urllib.parse import quote

import httpx

from app.services.licensing import evaluate_license, load_policy, normalize_license
from app.services.versioning import classify_update

logger = logging.getLogger("patchwatch.registry")

REGISTRY_URL = "https://registry.npmjs.org"
MAX_CONCURRENT = 10
RETRIES = 2
NON_REGISTRY_PREFIXES = ("git", "http", "file:", "link:", "workspace:")


def _doc_url(name: str, selector: str) -> str:
    # Scoped packages need the slash encoded: @scope/name -> @scope%2Fname
    return f"{REGISTRY_URL}/{quote(name, safe='@')}/{quote(selector, safe='')}"


async def _fetch_doc(client: httpx.AsyncClient, name: str, selector: str) -> dict | None:
    """Fetch one version document. None if the package/version doesn't exist (404)."""
    last_error: Exception | None = None
    for attempt in range(RETRIES):
        try:
            resp = await client.get(_doc_url(name, selector))
            if resp.status_code == 404:
                return None
            resp.raise_for_status()
            data = resp.json()
            return data if isinstance(data, dict) else None
        except (httpx.HTTPError, ValueError) as e:
            last_error = e
            if attempt + 1 < RETRIES:
                await asyncio.sleep(0.3)
    raise last_error  # type: ignore[misc]


async def _enrich_one(client: httpx.AsyncClient, sem: asyncio.Semaphore, dep: dict, allowed: set[str]) -> dict:
    name, version, spec = dep["name"], dep.get("version"), str(dep.get("spec") or "")
    result = {
        "latest_version": None,
        "update_type": "unknown",
        "license": None,
        "license_status": "unknown",
        "children": {},
        "error": None,
    }
    if spec.startswith(NON_REGISTRY_PREFIXES):
        result["error"] = "Not an npm registry package (git/url/file dependency)"
        return result

    async with sem:
        try:
            latest_doc = await _fetch_doc(client, name, "latest")
            if latest_doc is None:
                result["error"] = "Package not found on the npm registry"
                return result

            # Prefer the metadata of the version the project actually declares;
            # fall back to the latest release if that exact version isn't published.
            installed_doc = await _fetch_doc(client, name, version) if version else None
        except (httpx.HTTPError, ValueError) as e:
            logger.warning("npm registry lookup failed for %s: %s", name, e)
            result["error"] = f"npm registry lookup failed: {e}"
            return result

    doc = installed_doc or latest_doc
    latest_version = latest_doc.get("version")
    license_text = normalize_license(doc)
    children = doc.get("dependencies")

    result.update(
        latest_version=latest_version,
        update_type=classify_update(version, latest_version),
        license=license_text,
        license_status=evaluate_license(license_text, allowed),
        children=children if isinstance(children, dict) else {},
    )
    return result


async def enrich_dependencies(
    dependencies: list[dict], client: httpx.AsyncClient | None = None
) -> dict[str, dict]:
    """Look up every dependency on the npm registry. Returns {package name: enrichment}."""
    allowed = load_policy()
    sem = asyncio.Semaphore(MAX_CONCURRENT)
    unique = list({d["name"]: d for d in dependencies}.values())

    async def run(c: httpx.AsyncClient) -> dict[str, dict]:
        results = await asyncio.gather(*(_enrich_one(c, sem, d, allowed) for d in unique))
        return {d["name"]: r for d, r in zip(unique, results)}

    if client is not None:
        return await run(client)
    async with httpx.AsyncClient(timeout=10.0, headers={"Accept": "application/json"}) as c:
        return await run(c)
