"""Build the dependency graph (nodes + edges) the dashboard visualises.

The graph has three levels: the project (root) -> direct dependencies (from
package.json) -> each direct dependency's own dependencies ("transitive").

Without a lockfile the exact resolved version of a transitive dependency isn't
known, so transitive nodes carry the *declared range* (e.g. "^0.5.0") and are not
vulnerability-checked - only direct dependencies are.
"""

ROOT_ID = "__root__"
MAX_TRANSITIVE_NODES = 120  # keeps big projects (100+ deps) readable
FLAGGED_UPDATES = ("patch", "minor", "major")


def _is_flagged(row: dict) -> bool:
    return bool(row.get("vulnerable")) or row.get("update_type") in FLAGGED_UPDATES


def build_graph(rows: list[dict], max_transitive: int = MAX_TRANSITIVE_NODES) -> dict:
    """rows: one dict per direct dependency with keys
    name, version, spec, dev, update_type, license_status, vulnerable,
    highest_severity, children ({name: range})."""
    direct = {r["name"]: r for r in rows}

    nodes: dict[str, dict] = {
        ROOT_ID: {"id": ROOT_ID, "label": "project", "kind": "root", "version": None},
    }
    edges: list[dict] = []

    for name, r in direct.items():
        nodes[name] = {
            "id": name,
            "label": name,
            "kind": "direct",
            "version": r.get("version") or r.get("spec"),
            "dev": bool(r.get("dev")),
            "vulnerable": bool(r.get("vulnerable")),
            "severity": r.get("highest_severity"),
            "update_type": r.get("update_type") or "unknown",
            "license_status": r.get("license_status") or "unknown",
        }
        edges.append({"source": ROOT_ID, "target": name})

    # Flagged (vulnerable / outdated) parents first, so a cap never hides the interesting branches.
    ordered = sorted(direct.values(), key=lambda r: (not _is_flagged(r), r["name"]))

    transitive_ids: set[str] = set()
    total_transitive: set[str] = set()
    for r in ordered:
        for child, child_range in sorted((r.get("children") or {}).items()):
            if child not in direct:
                total_transitive.add(child)
            if child in direct:
                edges.append({"source": r["name"], "target": child})
                continue
            if child not in transitive_ids:
                if len(transitive_ids) >= max_transitive:
                    continue
                transitive_ids.add(child)
                nodes[child] = {
                    "id": child,
                    "label": child,
                    "kind": "transitive",
                    "version": str(child_range),
                }
            edges.append({"source": r["name"], "target": child})

    return {
        "nodes": list(nodes.values()),
        "edges": edges,
        "truncated_transitive": len(total_transitive) - len(transitive_ids),
    }
