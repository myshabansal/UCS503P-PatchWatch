"""Semantic-version helpers: compare two versions and classify the update."""

import re

_SEMVER_RE = re.compile(
    r"^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.\-]+))?(?:\+[0-9A-Za-z.\-]+)?$"
)

UPDATE_TYPES = ("up-to-date", "patch", "minor", "major", "unknown")


def parse_version(version: str | None):
    """'1.2.3-beta.1' -> (1, 2, 3, ['beta', '1']); None if it isn't plain semver."""
    if not isinstance(version, str):
        return None
    m = _SEMVER_RE.match(version.strip())
    if not m:
        return None
    major, minor, patch, pre = m.groups()
    return int(major), int(minor), int(patch), (pre.split(".") if pre else None)


def _compare_prerelease(a: list[str] | None, b: list[str] | None) -> int:
    # A version without a prerelease tag is newer than one with it (1.0.0 > 1.0.0-rc.1).
    if a is None and b is None:
        return 0
    if a is None:
        return 1
    if b is None:
        return -1
    for x, y in zip(a, b):
        if x == y:
            continue
        x_num, y_num = x.isdigit(), y.isdigit()
        if x_num and y_num:
            return -1 if int(x) < int(y) else 1
        if x_num != y_num:
            return -1 if x_num else 1  # numeric identifiers sort before alphanumeric
        return -1 if x < y else 1
    return (len(a) > len(b)) - (len(a) < len(b))


def compare_versions(a: str, b: str) -> int | None:
    """-1 if a < b, 0 if equal, 1 if a > b, None if either isn't parseable."""
    pa, pb = parse_version(a), parse_version(b)
    if pa is None or pb is None:
        return None
    if pa[:3] != pb[:3]:
        return -1 if pa[:3] < pb[:3] else 1
    return _compare_prerelease(pa[3], pb[3])


def classify_update(current: str | None, latest: str | None) -> str:
    """How far `current` is behind `latest`: up-to-date / patch / minor / major / unknown."""
    cmp = compare_versions(current, latest) if current and latest else None
    if cmp is None:
        return "unknown"
    if cmp >= 0:
        return "up-to-date"
    c, l = parse_version(current), parse_version(latest)
    if l[0] != c[0]:
        return "major"
    if l[1] != c[1]:
        return "minor"
    return "patch"
