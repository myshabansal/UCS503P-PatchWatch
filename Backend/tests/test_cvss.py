from app.main import _cvss_version
from app.services.vuln_checker import _cvss, _severity, cvss_rating

V3_CRITICAL = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"  # 9.8
V3_LOW = "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:N/A:N"  # 3.7
V4_CRITICAL = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N"  # 9.3


def test_cvss_v3_base_score():
    result = _cvss({"severity": [{"type": "CVSS_V3", "score": V3_CRITICAL}]})
    assert result == {"score": 9.8, "vector": V3_CRITICAL}


def test_cvss_v4_used_when_no_v3():
    result = _cvss({"severity": [{"type": "CVSS_V4", "score": V4_CRITICAL}]})
    assert result["score"] == 9.3


def test_cvss_prefers_v3_over_v4():
    vuln = {"severity": [{"type": "CVSS_V4", "score": V4_CRITICAL}, {"type": "CVSS_V3", "score": V3_LOW}]}
    assert _cvss(vuln)["score"] == 3.7


def test_cvss_read_from_affected_entries():
    vuln = {"affected": [{"severity": [{"type": "CVSS_V3", "score": V3_CRITICAL}]}]}
    assert _cvss(vuln)["score"] == 9.8


def test_cvss_missing_or_malformed_vector_returns_none():
    assert _cvss({}) is None
    assert _cvss({"severity": [{"type": "CVSS_V3", "score": "not-a-vector"}]}) is None


def test_cvss_rating_boundaries():
    assert cvss_rating(9.0) == "CRITICAL"
    assert cvss_rating(8.9) == "HIGH"
    assert cvss_rating(7.0) == "HIGH"
    assert cvss_rating(6.9) == "MEDIUM"
    assert cvss_rating(4.0) == "MEDIUM"
    assert cvss_rating(3.9) == "LOW"
    assert cvss_rating(0.1) == "LOW"
    assert cvss_rating(0) == "UNKNOWN"


def test_severity_follows_cvss_over_advisory_label():
    vuln = {"database_specific": {"severity": "HIGH"}}
    assert _severity(vuln, {"score": 9.8, "vector": V3_CRITICAL}) == "CRITICAL"


def test_severity_falls_back_to_advisory_label():
    assert _severity({"database_specific": {"severity": "MODERATE"}}, None) == "MEDIUM"
    assert _severity({}, None) == "UNKNOWN"


def test_cvss_version_from_vector():
    assert _cvss_version(V3_CRITICAL) == "3.1"
    assert _cvss_version(V4_CRITICAL) == "4.0"
    assert _cvss_version(None) is None
