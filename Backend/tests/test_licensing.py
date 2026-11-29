import json

from app.services.licensing import evaluate_license, load_policy, normalize_license

ALLOWED = {"mit", "apache-2.0", "bsd-3-clause"}


def test_normalize_handles_all_shapes():
    assert normalize_license({"license": "MIT"}) == "MIT"
    assert normalize_license({"license": {"type": "ISC", "url": "x"}}) == "ISC"
    assert normalize_license({"licenses": [{"type": "MIT"}]}) == "MIT"
    assert normalize_license({"licenses": [{"type": "MIT"}, {"type": "Apache-2.0"}]}) == "(MIT OR Apache-2.0)"
    assert normalize_license({}) is None
    assert normalize_license(None) is None
    assert normalize_license({"license": "  "}) is None


def test_evaluate_simple_and_unknown():
    assert evaluate_license("MIT", ALLOWED) == "allowed"
    assert evaluate_license("mit", ALLOWED) == "allowed"
    assert evaluate_license("GPL-3.0", ALLOWED) == "review"
    assert evaluate_license(None, ALLOWED) == "unknown"
    assert evaluate_license("SEE LICENSE IN LICENSE.md", ALLOWED) == "unknown"


def test_evaluate_expressions():
    assert evaluate_license("(MIT OR GPL-3.0)", ALLOWED) == "allowed"
    assert evaluate_license("(GPL-3.0 OR AGPL-3.0)", ALLOWED) == "review"
    assert evaluate_license("(MIT AND GPL-3.0)", ALLOWED) == "review"
    assert evaluate_license("(MIT AND Apache-2.0)", ALLOWED) == "allowed"


def test_policy_is_loaded_from_file_and_falls_back(tmp_path):
    f = tmp_path / "policy.json"
    f.write_text(json.dumps({"allowed": ["WTFPL"]}))
    assert load_policy(f) == {"wtfpl"}

    bad = tmp_path / "bad.json"
    bad.write_text("{not json")
    assert "mit" in load_policy(bad)  # built-in fallback, no crash
    assert "mit" in load_policy(tmp_path / "missing.json")


def test_shipped_policy_is_valid():
    assert {"mit", "apache-2.0", "bsd-3-clause"} <= load_policy()


def test_common_non_spdx_spellings_are_recognised_but_ambiguous_ones_are_not():
    assert evaluate_license("Apache2", {"apache-2.0"}) == "allowed"
    assert evaluate_license("MIT License", {"mit"}) == "allowed"
    assert evaluate_license("Apache", {"apache-2.0"}) == "review"  # 1.1? 2.0? - a human should look
    assert evaluate_license("BSD", {"bsd-3-clause"}) == "review"
