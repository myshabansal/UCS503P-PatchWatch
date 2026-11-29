import asyncio

import httpx

from app.services.registry import enrich_dependencies


def run(deps, handler):
    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            return await enrich_dependencies(deps, client=c)
    return asyncio.run(go())


def dep(name, version, spec=None):
    return {"name": name, "version": version, "spec": spec or version, "dev": False}


def test_enrichment_happy_path_and_fallbacks():
    def handler(request):
        path = request.url.path
        if path == "/lodash/latest":
            return httpx.Response(200, json={"version": "4.17.21", "license": "MIT", "dependencies": {}})
        if path == "/lodash/4.17.15":
            return httpx.Response(200, json={"version": "4.17.15", "license": "MIT", "dependencies": {"x": "^1"}})
        if path == "/old/latest":
            return httpx.Response(200, json={"version": "2.0.0", "license": "ISC"})
        if path == "/old/1.0.0":
            return httpx.Response(404, json={})  # declared version isn't published
        if path == "/@scope/pkg/latest":
            return httpx.Response(200, json={"version": "1.0.0", "licenses": [{"type": "GPL-3.0"}]})
        return httpx.Response(404, json={})

    out = run([dep("lodash", "4.17.15"), dep("old", "1.0.0"), dep("@scope/pkg", "1.0.0")], handler)

    assert out["lodash"]["update_type"] == "patch"
    assert out["lodash"]["latest_version"] == "4.17.21"
    assert out["lodash"]["license_status"] == "allowed"
    assert out["lodash"]["children"] == {"x": "^1"}
    # unpublished exact version -> falls back to the latest release's license
    assert out["old"]["license"] == "ISC" and out["old"]["update_type"] == "major"
    assert out["@scope/pkg"]["license_status"] == "review"


def test_failures_are_recorded_per_package_not_raised():
    def handler(request):
        if request.url.path.startswith("/boom"):
            return httpx.Response(503)
        if request.url.path.startswith("/ghost"):
            return httpx.Response(404)
        return httpx.Response(200, json={"version": "1.0.0", "license": "MIT"})

    out = run([dep("boom", "1.0.0"), dep("ghost", "1.0.0"), dep("fine", "1.0.0"),
               dep("gitdep", None, spec="git+https://github.com/x/y.git")], handler)

    assert "registry lookup failed" in out["boom"]["error"]
    assert "not found" in out["ghost"]["error"]
    assert "git" in out["gitdep"]["error"].lower()
    assert out["fine"]["error"] is None and out["fine"]["update_type"] == "up-to-date"
    assert out["boom"]["license_status"] == "unknown"
