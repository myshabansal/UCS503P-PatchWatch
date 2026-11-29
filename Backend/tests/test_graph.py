from app.services.graph import ROOT_ID, build_graph


def row(name, **kw):
    base = {"name": name, "version": "1.0.0", "spec": "^1.0.0", "dev": False,
            "update_type": "up-to-date", "license_status": "allowed",
            "vulnerable": False, "highest_severity": None, "children": {}}
    base.update(kw)
    return base


def test_levels_and_edges():
    g = build_graph([row("express", children={"debug": "^2.0.0", "cookie": "0.5.0"}), row("lodash")])
    nodes = {n["id"]: n for n in g["nodes"]}
    assert nodes[ROOT_ID]["kind"] == "root"
    assert nodes["express"]["kind"] == "direct"
    assert nodes["debug"]["kind"] == "transitive" and nodes["debug"]["version"] == "^2.0.0"
    assert {"source": ROOT_ID, "target": "lodash"} in g["edges"]
    assert {"source": "express", "target": "cookie"} in g["edges"]
    assert g["truncated_transitive"] == 0


def test_shared_child_is_one_node_with_two_parents():
    g = build_graph([row("a", children={"shared": "^1"}), row("b", children={"shared": "^1"})])
    assert sum(1 for n in g["nodes"] if n["id"] == "shared") == 1
    assert {"source": "a", "target": "shared"} in g["edges"]
    assert {"source": "b", "target": "shared"} in g["edges"]


def test_child_that_is_also_direct_stays_direct():
    g = build_graph([row("express", children={"debug": "^2"}), row("debug")])
    assert next(n for n in g["nodes"] if n["id"] == "debug")["kind"] == "direct"
    assert {"source": "express", "target": "debug"} in g["edges"]


def test_cap_keeps_flagged_branches_and_reports_truncation():
    rows = [row("clean", children={f"c{i}": "1" for i in range(5)}),
            row("bad", vulnerable=True, highest_severity="high", children={f"b{i}": "1" for i in range(5)})]
    g = build_graph(rows, max_transitive=5)
    ids = {n["id"] for n in g["nodes"]}
    assert {f"b{i}" for i in range(5)} <= ids          # vulnerable parent's children survive the cap
    assert not any(i.startswith("c") and i != "clean" for i in ids)
    assert g["truncated_transitive"] == 5
    assert all(e["target"] in ids for e in g["edges"])  # no dangling edges
