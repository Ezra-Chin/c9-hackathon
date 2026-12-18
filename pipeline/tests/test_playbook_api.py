"""Tests for the Playbook API (pipeline/playbook_api.py + playbook_db.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

Every test gets its own empty playbook file in a temporary folder, so the coach's real
pipeline/out/playbook.duckdb and the match database are never touched.
"""
from __future__ import annotations

import sys
from pathlib import Path

import duckdb
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))   # pipeline/ (scripts import each other by name)

import playbook_api  # noqa: E402
from playbook_db import PlaybookDB  # noqa: E402


@pytest.fixture()
def pb(tmp_path) -> PlaybookDB:
    return PlaybookDB(tmp_path / "playbook.duckdb")


@pytest.fixture()
def client(pb) -> TestClient:
    app = FastAPI()
    app.include_router(playbook_api.router)
    app.dependency_overrides[playbook_api.get_playbook] = lambda: pb
    return TestClient(app)


def new_board(client, **kw):
    body = {"team_id": "3429", "title": "Haven B split", "map": "haven", "side": "atk", **kw}
    r = client.post("/api/playbook/boards", json=body)
    assert r.status_code == 201, r.text
    return r.json()


ITEMS = [
    {"id": "a1", "kind": "agent", "x": 0.4, "y": 0.5, "agent": "cypher", "team": "them"},
    {"id": "u1", "kind": "utility", "x": 0.42, "y": 0.52, "util": "smoke", "radius": 0.03, "team": "us"},
    {"id": "r1", "kind": "arrow", "points": [[0.1, 0.1], [0.3, 0.2], [0.4, 0.5]], "colour": "#00aeef", "dashed": True},
    {"id": "t1", "kind": "text", "x": 0.2, "y": 0.8, "text": "Wait for the dart"},
    {"id": "z1", "kind": "zone", "points": [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2]], "colour": "#ff9a3c"},
]


def test_empty_file_lists_nothing(client, pb):
    r = client.get("/api/playbook/boards", params={"team": "3429"})
    assert r.status_code == 200 and r.json() == {"boards": []}
    assert not pb.path.exists()            # reading never creates the file


def test_create_and_get(client):
    b = new_board(client, round_type="pistol", checklist=[{"text": "Practise the lineup"}])
    assert b["id"].startswith("b_") and b["title"] == "Haven B split" and b["map"] == "haven"
    assert b["side"] == "atk" and b["round_type"] == "pistol" and b["status"] == "idea"
    assert b["checklist"] == [{"text": "Practise the lineup", "done": False}]
    assert b["items"] == [] and b["evidence"] == []
    got = client.get(f"/api/playbook/boards/{b['id']}").json()
    assert got == b


def test_bonus_round_type(client):
    b = new_board(client, round_type="bonus")
    assert b["round_type"] == "bonus"
    r = client.put(f"/api/playbook/boards/{b['id']}", json={"round_type": "full"})
    assert r.status_code == 200 and r.json()["round_type"] == "full"
    assert client.put(f"/api/playbook/boards/{b['id']}", json={"round_type": "thrifty"}).status_code == 422


def test_bad_values_are_refused(client):
    assert client.post("/api/playbook/boards", json={"team_id": "1", "map": "haven", "side": "left"}).status_code == 422
    b = new_board(client)
    assert client.put(f"/api/playbook/boards/{b['id']}", json={"status": "done"}).status_code == 422
    assert client.put(f"/api/playbook/boards/{b['id']}", json={"items": [{"id": "x", "kind": "laser"}]}).status_code == 422
    assert client.get("/api/playbook/boards/b_nope").status_code == 404


def test_update_fields_and_drawing(client):
    b = new_board(client)
    r = client.put(f"/api/playbook/boards/{b['id']}", json={
        "title": "B split v2", "status": "practising", "notes": "**Fake A** first",
        "checklist": [{"text": "Smokes", "done": True}], "layer_opacity": 0.3, "items": ITEMS})
    assert r.status_code == 200, r.text
    u = r.json()
    assert u["title"] == "B split v2" and u["status"] == "practising" and u["notes"] == "**Fake A** first"
    assert u["checklist"] == [{"text": "Smokes", "done": True}] and u["layer_opacity"] == 0.3
    assert u["updated_at"] >= b["updated_at"]
    # every shape comes back exactly, in drawing order
    assert [i["id"] for i in u["items"]] == ["a1", "u1", "r1", "t1", "z1"]
    assert u["items"][0] == ITEMS[0]
    assert u["items"][2]["points"] == [[0.1, 0.1], [0.3, 0.2], [0.4, 0.5]] and u["items"][2]["dashed"] is True
    assert u["items"][3]["text"] == "Wait for the dart"
    # fields not sent stay; a smaller drawing replaces the old one
    u2 = client.put(f"/api/playbook/boards/{b['id']}", json={"items": ITEMS[:1]}).json()
    assert u2["title"] == "B split v2" and len(u2["items"]) == 1


def test_specific_ability_markers_round_trip(client):
    """A specific ability (agent + ability + angle) next to an old generic marker: both come back unchanged."""
    b = new_board(client)
    items = [
        {"id": "g1", "kind": "utility", "x": 0.3, "y": 0.3, "util": "smoke", "radius": 0.035, "team": "them"},
        {"id": "s1", "kind": "utility", "x": 0.5, "y": 0.4, "util": "wall", "radius": 0.12, "team": "us",
         "agent": "viper", "ability": "toxic-screen", "angle": 35},
        {"id": "s2", "kind": "utility", "x": 0.6, "y": 0.6, "util": "recon", "radius": 0.06, "team": "them",
         "agent": "sova", "ability": "recon-bolt"},
    ]
    u = client.put(f"/api/playbook/boards/{b['id']}", json={"items": items}).json()
    assert u["items"] == items
    assert client.get(f"/api/playbook/boards/{b['id']}").json()["items"] == items


def test_agent_refs_have_the_kit_with_icons():
    """/api/meta's agents carry the kit (C, Q, E, X) with valorant-api.com icons; ids match the ability names map."""
    from queries.teams import refs
    _, agents = refs()
    viper = agents["viper"]
    assert [(k["key"], k["name"]) for k in viper["kit"]] == [
        ("C", "Snake Bite"), ("Q", "Poison Cloud"), ("E", "Toxic Screen"), ("X", "Viper's Pit")]
    for a in agents.values():
        assert len(a["kit"]) == 4 and all(k["icon"].startswith("https://") for k in a["kit"])
        assert {k["id"] for k in a["kit"]} == set(a["abilities"])


def test_list_order_duplicate_reorder_delete(client):
    a = new_board(client, title="A")
    b = new_board(client, title="B")
    new_board(client, team_id="79", title="other team")
    titles = lambda: [x["title"] for x in client.get("/api/playbook/boards", params={"team": "3429"}).json()["boards"]]
    assert titles() == ["B", "A"]                      # newest on top, other teams not listed

    client.put(f"/api/playbook/boards/{a['id']}", json={"items": ITEMS})
    client.post(f"/api/playbook/boards/{a['id']}/evidence",
                json={"type": "map", "title": "Haven", "route": "#/team/3429/maps/haven"})
    d = client.post(f"/api/playbook/boards/{a['id']}/duplicate")
    assert d.status_code == 201
    dup = d.json()
    assert dup["title"] == "A (copy)" and len(dup["items"]) == 5 and len(dup["evidence"]) == 1
    assert dup["evidence"][0]["id"] != client.get(f"/api/playbook/boards/{a['id']}").json()["evidence"][0]["id"]
    assert titles() == ["B", "A", "A (copy)"]          # right under the original

    listed = client.get("/api/playbook/boards", params={"team": "3429"}).json()["boards"]
    assert {x["title"]: (x["items"], x["evidence"]) for x in listed}["A (copy)"] == (5, 1)
    full = client.get("/api/playbook/boards", params={"team": "3429", "full": 1}).json()["boards"]
    assert len(full[1]["items"]) == 5

    r = client.post("/api/playbook/reorder", json={"team_id": "3429", "ids": [dup["id"], a["id"]]})
    assert [x["title"] for x in r.json()["boards"]] == ["A (copy)", "A", "B"]

    assert client.delete(f"/api/playbook/boards/{a['id']}").json() == {"deleted": True}
    assert titles() == ["A (copy)", "B"]
    assert client.get(f"/api/playbook/boards/{a['id']}").status_code == 404
    assert client.delete(f"/api/playbook/boards/{a['id']}").status_code == 404
    assert len(client.get(f"/api/playbook/boards/{dup['id']}").json()["items"]) == 5   # the copy is independent


def test_evidence(client):
    b = new_board(client)
    layer = {"kind": "utility", "team": "3429", "file": "haven_cypher.json", "ability": "trapwire", "side": "defender"}
    r = client.post(f"/api/playbook/boards/{b['id']}/evidence", json={
        "type": "utility", "title": "Cypher Trapwire, defense", "stat": "69% in the C site area",
        "sample": "58 casts over 24 defense rounds", "route": "#/team/3429/utility?map=haven&agent=cypher",
        "layer": layer})
    assert r.status_code == 201, r.text
    ev = r.json()["evidence"]
    assert len(ev) == 1 and ev[0]["layer"] == layer and ev[0]["layer_on"] is False
    assert ev[0]["sample"] == "58 casts over 24 defense rounds" and ev[0]["route"].startswith("#/team/3429/utility")
    eid = ev[0]["id"]

    on = client.patch(f"/api/playbook/evidence/{eid}", json={"layer_on": True}).json()
    assert on["evidence"][0]["layer_on"] is True
    client.post(f"/api/playbook/boards/{b['id']}/evidence", json={"type": "weapons", "title": "Op", "route": "#/team/3429/weapons"})
    after = client.delete(f"/api/playbook/evidence/{eid}").json()
    assert [e["title"] for e in after["evidence"]] == ["Op"]
    assert client.delete(f"/api/playbook/evidence/{eid}").status_code == 404
    # routes must be Recon hash routes, and the board must exist
    assert client.post(f"/api/playbook/boards/{b['id']}/evidence", json={"type": "map", "title": "x", "route": "http://x"}).status_code == 422
    assert client.post("/api/playbook/boards/b_nope/evidence", json={"type": "map", "title": "x", "route": "#/"}).status_code == 404
    # deleting the board removes its evidence
    client.delete(f"/api/playbook/boards/{b['id']}")
    assert client.patch(f"/api/playbook/evidence/{after['evidence'][0]['id']}", json={"layer_on": True}).status_code == 404


def test_persists_across_instances(tmp_path):
    """A new API process (new PlaybookDB on the same file) sees the boards: it's a real file, not memory."""
    path = tmp_path / "playbook.duckdb"
    b = PlaybookDB(path).create_board("79", "Lotus retake", "lotus")
    assert PlaybookDB(path).get_board(b["id"])["title"] == "Lotus retake"


def test_locked_file_gives_423(client, pb):
    """Another program holding the file for writing (DataGrip without read-only) -> 423 + a plain message, no crash.
    DuckDB locks per process, so the "other program" is a child process holding the file open."""
    import subprocess
    import textwrap
    import time

    new_board(client)                                   # the file exists
    holder = subprocess.Popen([sys.executable, "-c", textwrap.dedent(f"""
        import duckdb, sys, time
        con = duckdb.connect({str(pb.path)!r})
        print('ready', flush=True)
        time.sleep(30)
    """)], stdout=subprocess.PIPE, text=True)
    try:
        assert holder.stdout.readline().strip() == "ready"
        r = client.post("/api/playbook/boards", json={"team_id": "3429", "map": "haven"})
        assert r.status_code == 423 and r.json()["locked"] is True and "DataGrip" in r.json()["error"]
        assert client.get("/api/playbook/boards", params={"team": "3429"}).status_code == 423
    finally:
        holder.kill()
        holder.wait()
    time.sleep(0.2)
    assert len(client.get("/api/playbook/boards", params={"team": "3429"}).json()["boards"]) == 1   # works again


def test_read_only_reader_can_stay_connected(client, pb):
    """DataGrip connected READ-ONLY: listing still works (both read-only)."""
    import subprocess
    import textwrap

    new_board(client)
    holder = subprocess.Popen([sys.executable, "-c", textwrap.dedent(f"""
        import duckdb, time
        con = duckdb.connect({str(pb.path)!r}, read_only=True)
        print('ready', flush=True)
        time.sleep(30)
    """)], stdout=subprocess.PIPE, text=True)
    try:
        assert holder.stdout.readline().strip() == "ready"
        assert len(client.get("/api/playbook/boards", params={"team": "3429"}).json()["boards"]) == 1
    finally:
        holder.kill()
        holder.wait()


def test_schema_has_comments(pb):
    pb.create_board("79", "x", "haven")
    con = duckdb.connect(str(pb.path), read_only=True)
    comments = dict(con.execute("SELECT table_name, comment FROM duckdb_tables()").fetchall())
    con.close()
    assert set(comments) >= {"boards", "board_items", "board_evidence"}
    assert all(comments[t] for t in ("boards", "board_items", "board_evidence"))


def test_mounted_in_recon_api(pb):
    """The real Recon app serves the playbook routes (no lifespan: the match database isn't opened)."""
    import api
    api.app.dependency_overrides[playbook_api.get_playbook] = lambda: pb
    try:
        c = TestClient(api.app)
        assert c.get("/api/playbook/boards", params={"team": "79"}).json() == {"boards": []}
        assert c.post("/api/playbook/boards", json={"team_id": "79", "map": "lotus"}).status_code == 201
    finally:
        api.app.dependency_overrides.clear()
