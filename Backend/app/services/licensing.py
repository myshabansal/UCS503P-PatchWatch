"""License normalisation and policy evaluation."""

import json
import logging
import os
import re
from pathlib import Path

logger = logging.getLogger("patchwatch.licensing")

DEFAULT_POLICY_PATH = Path(__file__).resolve().parent.parent.parent / "license_policy.json"
FALLBACK_ALLOWED = ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC"]

LICENSE_STATUSES = ("allowed", "review", "unknown")

# Older packages use non-SPDX spellings. Only unambiguous ones are mapped:
# a bare "Apache" or "BSD" could mean several versions, so those stay flagged for review.
SPDX_ALIASES = {
    "apache2": "Apache-2.0",
    "apache-2": "Apache-2.0",
    "apache 2": "Apache-2.0",
    "apache 2.0": "Apache-2.0",
    "apache license 2.0": "Apache-2.0",
    "apache license, version 2.0": "Apache-2.0",
    "mit license": "MIT",
    "the mit license": "MIT",
    "expat": "MIT",
}


def _canonical(token: str) -> str:
    return SPDX_ALIASES.get(token.strip().lower(), token.strip())


def load_policy(path: str | os.PathLike | None = None) -> set[str]:
    """Return the set of allowed licenses (case-insensitive). Never raises."""
    policy_path = Path(path or os.environ.get("PATCHWATCH_LICENSE_POLICY") or DEFAULT_POLICY_PATH)
    try:
        data = json.loads(policy_path.read_text(encoding="utf-8"))
        allowed = data.get("allowed")
        if not isinstance(allowed, list) or not all(isinstance(x, str) for x in allowed):
            raise ValueError("'allowed' must be a list of strings")
    except (OSError, ValueError) as e:  # json.JSONDecodeError is a ValueError
        logger.warning("Could not read license policy %s (%s); using built-in defaults", policy_path, e)
        allowed = FALLBACK_ALLOWED
    return {a.lower() for a in allowed}


def normalize_license(version_doc: dict | None) -> str | None:
    """Pull a license string out of an npm version document, handling legacy shapes."""
    if not isinstance(version_doc, dict):
        return None
    raw = version_doc.get("license")
    if raw is None and version_doc.get("licenses"):
        raw = version_doc["licenses"]

    if isinstance(raw, str):
        value = raw.strip()
    elif isinstance(raw, dict):  # legacy: {"type": "MIT", "url": "..."}
        value = str(raw.get("type") or "").strip()
    elif isinstance(raw, list):  # legacy: [{"type": "MIT"}, {"type": "Apache-2.0"}]
        types = [str(x.get("type") if isinstance(x, dict) else x).strip() for x in raw]
        types = [t for t in types if t and t != "None"]
        value = types[0] if len(types) == 1 else (f"({' OR '.join(types)})" if types else "")
    else:
        value = ""
    return value or None


def evaluate_license(license_text: str | None, allowed: set[str]) -> str:
    """'allowed', 'review' or 'unknown' for a license string / simple SPDX expression."""
    if not license_text:
        return "unknown"
    text = license_text.strip()
    if text.upper().startswith("SEE LICENSE") or text.upper() in {"UNKNOWN", "NONE", "NOASSERTION"}:
        return "unknown"

    # "(MIT OR Apache-2.0)" is fine if either alternative is fully allowed;
    # "(MIT AND GPL-3.0)" needs every part allowed.
    expression = text.strip("()")
    for alternative in re.split(r"\s+OR\s+", expression, flags=re.IGNORECASE):
        parts = [p.strip("() ") for p in re.split(r"\s+AND\s+", alternative, flags=re.IGNORECASE)]
        if parts and all(_canonical(p).lower() in allowed for p in parts):
            return "allowed"
    return "review"
