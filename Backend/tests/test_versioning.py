from app.services.versioning import classify_update, compare_versions


def test_classify_update_levels():
    assert classify_update("4.17.15", "4.17.21") == "patch"
    assert classify_update("4.16.0", "4.21.2") == "minor"
    assert classify_update("0.21.0", "1.7.2") == "major"
    assert classify_update("1.2.3", "1.2.3") == "up-to-date"


def test_newer_than_latest_is_up_to_date():
    assert classify_update("5.0.0", "4.9.9") == "up-to-date"


def test_numeric_not_string_comparison():
    assert compare_versions("1.10.0", "1.9.0") == 1
    assert classify_update("1.9.0", "1.10.0") == "minor"


def test_prerelease_ordering():
    assert compare_versions("1.0.0-rc.1", "1.0.0") == -1
    assert compare_versions("1.0.0-beta.2", "1.0.0-beta.11") == -1
    assert classify_update("1.0.0-rc.1", "1.0.0") == "patch"


def test_unparseable_is_unknown():
    assert classify_update(None, "1.0.0") == "unknown"
    assert classify_update("1.0.0", None) == "unknown"
    assert classify_update("latest", "1.0.0") == "unknown"
    assert classify_update("1.0", "1.0.0") == "unknown"
