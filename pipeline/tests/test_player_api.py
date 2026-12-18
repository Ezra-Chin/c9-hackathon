"""Tests for the player profile endpoint, GET /api/player/{team}/{player} (pipeline/queries/player.py + api.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

The API gets a tiny in-memory match database (two maps on two patches, a few rounds written by hand), so the
numbers below can be checked by eye. The last test compares with /api/stats on the real database when it exists.
"""
from __future__ import annotations

import sys
from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))   # pipeline/ (scripts import each other by name)

import api  # noqa: E402
import db  # noqa: E402
from queries import player as q_player  # noqa: E402

US, THEM = "1", "2"
ROSTER = [("p1", "alpha", "jett"), ("p2", "bravo", "sova"), ("p3", "charlie", "omen"), ("p4", "delta", "killjoy"),
          ("p5", "echo", "kayo")]
FOES = [("e1", "foe1", "raze"), ("e2", "foe2", "fade"), ("e3", "foe3", "viper"), ("e4", "foe4", "cypher"),
        ("e5", "foe5", "breach")]


def summary(gid, mp, date, patch, winner, rounds, agent="jett"):
    us = [{"id": i, "name": n, "agent": agent if i == "p1" else a} for i, n, a in ROSTER]
    return {"game_id": gid, "map": mp, "date": date, "patch": patch, "winner": winner, "series_id": f"s{gid}",
            "game_number": 1, "round_log": rounds,
            "teams": [{"id": US, "name": "Us", "players": us},
                      {"id": THEM, "name": "Them", "players": [{"id": i, "name": n, "agent": a} for i, n, a in FOES]}]}


ATK, DEF = {US: "attacker", THEM: "defender"}, {US: "defender", THEM: "attacker"}
MAPS = [
    # g1, Haven, patch 12.07, won; p1 on Jett
    summary("g1", "haven", "2026-01-01T00:00:00Z", "12.07", US,
            [(1, US, ATK), (2, THEM, ATK), (3, US, DEF)]),
    # g2, Lotus, patch 12.08, lost; p1 on Raze
    summary("g2", "lotus", "2026-02-01T00:00:00Z", "12.08", THEM,
            [(1, THEM, DEF), (2, US, DEF)], agent="raze"),
]
# (game, round, killer, victim, weapon, killer team, victim team, team kill)
KILLS = [
    ("g1", 1, "p1", "e1", "vandal", US, THEM, False),       # p1 first kill, vandal, attack, round won
    ("g1", 1, "p1", "e2", "vandal", US, THEM, False),
    ("g1", 1, "e3", "p2", "phantom", THEM, US, False),
    ("g1", 2, "e1", "p1", "operator", THEM, US, False),     # p1 first death, attack, round lost
    ("g1", 2, "p1", "e4", "sheriff", US, THEM, False),       # a pistol kill
    ("g1", 3, "p3", "p1", "classic", US, US, True),          # a team kill: never counts
    ("g1", 3, "p1", "e5", "operator", US, THEM, False),      # p1 first kill with the Op (held), defence
    ("g2", 1, "e2", "p1", "vandal", THEM, US, False),        # p1 first death, defence
    ("g2", 2, "p2", "e1", "judge", US, THEM, False),         # someone else's first kill
    ("g2", 2, "p1", "e3", "blade-storm", US, THEM, False),   # an ability kill -> "other"
]
# (game, round, player, damage, guns held at buy end)
PLAYER_ROUNDS = [
    ("g1", 1, "p1", 300, ["classic", "vandal"]), ("g1", 2, "p1", 120, ["classic", "vandal"]),
    ("g1", 3, "p1", 150, ["classic", "operator"]), ("g2", 1, "p1", 30, ["vandal"]),
    ("g2", 2, "p1", 200, ["classic", "spectre"]),
]


def make_con() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE games (game_id VARCHAR, valid BOOLEAN)")
    con.execute("CREATE TABLE rounds (game_id VARCHAR, round_number INTEGER, counted BOOLEAN)")
    con.execute("""CREATE TABLE kills (game_id VARCHAR, round_number INTEGER, kill_no INTEGER, occurred_at INTEGER,
                   killer_id VARCHAR, victim_id VARCHAR, weapon VARCHAR, killer_team_id VARCHAR,
                   victim_team_id VARCHAR, team_kill BOOLEAN)""")
    con.execute("""CREATE TABLE player_rounds (game_id VARCHAR, round_number INTEGER, player_id VARCHAR,
                   damage INTEGER, guns VARCHAR[])""")
    for m in MAPS:
        con.execute("INSERT INTO games VALUES (?, true)", [m["game_id"]])
        for n, *_ in m["round_log"]:
            con.execute("INSERT INTO rounds VALUES (?, ?, true)", [m["game_id"], n])
    for i, (g, n, k, v, w, kt, vt, tk) in enumerate(KILLS):
        con.execute("INSERT INTO kills VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [g, n, i, i, k, v, w, kt, vt, tk])
    for row in PLAYER_ROUNDS:
        con.execute("INSERT INTO player_rounds VALUES (?, ?, ?, ?, ?)", list(row))
    return con


@pytest.fixture()
def client(tmp_path, monkeypatch) -> TestClient:
    store = api.Store(tmp_path / "missing.duckdb")       # no file: nothing real is opened
    store.con = make_con()
    base = {"maps": MAPS, "by_date": MAPS, "by_team": {US: MAPS, THEM: MAPS}, "team_bytes": {},
            "index": [{"id": US, "name": "Us"}, {"id": THEM, "name": "Them"}], "order": {}}
    monkeypatch.setattr(store, "base", lambda: base)
    monkeypatch.setattr(api, "store", store)
    yield TestClient(api.app)                             # no lifespan: the real database isn't opened
    store.con.close()


def test_profile_header_and_agents(client):
    r = client.get(f"/api/player/{US}/p1")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["player"] == {"id": "p1", "name": "alpha", "team": {"id": US, "name": "Us"}, "maps": 2, "rounds": 5,
                           "main_agent": "jett", "k": 5, "d": 2, "kd": 2.5, "adr": 160.0}
    agents = {a["agent"]: a for a in d["agents"]}
    assert list(agents) == ["jett", "raze"]
    jett, raze = agents["jett"], agents["raze"]
    assert (jett["maps"], jett["maps_won"], jett["rounds"], jett["rounds_won"]) == (1, 1, 3, 2)
    assert (jett["k"], jett["d"], jett["kd"], jett["adr"]) == (4, 1, 4.0, 190.0)
    assert jett["map_win_pct"] == 100.0 and jett["round_win_pct"] == 66.7
    assert (raze["k"], raze["d"], raze["kd"], raze["map_win_pct"], raze["round_win_pct"]) == (1, 1, 1.0, 0.0, 50.0)


def test_every_gun(client):
    d = client.get(f"/api/player/{US}/p1").json()
    guns = {g["gun"]: g for g in d["guns"]}
    assert [g["kills"] for g in d["guns"]] == sorted((g["kills"] for g in d["guns"]), reverse=True)
    v = guns["vandal"]
    assert (v["type"], v["kills"], v["kills_pct"], v["held_rounds"], v["held_kills"], v["kpr_held"], v["fk"]) == \
           ("rifle", 2, 40.0, 3, 2, 0.67, 1)
    op = guns["operator"]
    assert (op["type"], op["kills"], op["held_rounds"], op["kpr_held"], op["fk"]) == ("sniper", 1, 1, 1.0, 1)
    assert guns["sheriff"]["type"] == "pistol" and guns["sheriff"]["kills"] == 1
    assert guns["sheriff"]["held_rounds"] == 0 and guns["sheriff"]["kpr_held"] is None   # picked up, never held
    assert guns["classic"]["kills"] == 0 and guns["classic"]["held_rounds"] == 4          # held, no kills: listed
    assert guns["spectre"]["type"] == "smg" and guns["blade-storm"]["type"] == "other"
    assert "judge" not in guns                                                            # someone else's gun
    assert sum(g["kills"] for g in d["guns"]) == d["player"]["k"]
    assert [t["type"] for t in d["types"]] == ["rifle", "sniper", "smg", "pistol", "other"]
    assert {t["type"]: t["kills"] for t in d["types"]} == {"rifle": 2, "sniper": 1, "smg": 0, "pistol": 1, "other": 1}


def test_opening_duels(client):
    o = client.get(f"/api/player/{US}/p1").json()["opening"]
    assert (o["fk"], o["fd"], o["net"], o["rounds"], o["fk_pct"]) == (2, 2, 0, 5, 40.0)
    atk, de = o["by_side"]["attacker"], o["by_side"]["defender"]
    assert (atk["rounds"], atk["fk"], atk["fd"], atk["won_after_fk_pct"], atk["won_after_fd_pct"]) == (2, 1, 1, 100.0, 0.0)
    assert (de["rounds"], de["fk"], de["fd"], de["net"]) == (3, 1, 1, 0)
    assert {g["gun"]: g["fk"] for g in o["guns"]} == {"vandal": 1, "operator": 1}
    by_map = {b["map"]: b for b in o["by_map"]}
    assert (by_map["haven"]["fk"], by_map["haven"]["fd"], by_map["haven"]["net"]) == (2, 1, 1)
    assert (by_map["lotus"]["fk"], by_map["lotus"]["fd"], by_map["lotus"]["net"]) == (0, 1, -1)


def test_patch_filter(client):
    d = client.get(f"/api/player/{US}/p1", params={"patches": "12.08"}).json()
    assert d["patches"] == ["12.08"]
    assert (d["player"]["maps"], d["player"]["rounds"], d["player"]["k"]) == (1, 2, 1)
    assert [a["agent"] for a in d["agents"]] == ["raze"] and d["player"]["main_agent"] == "raze"
    assert {g["gun"] for g in d["guns"]} == {"blade-storm", "vandal", "classic", "spectre"}
    assert [b["map"] for b in d["opening"]["by_map"]] == ["lotus"]
    both = client.get(f"/api/player/{US}/p1", params={"patches": "12.07,12.08"}).json()
    assert both["player"] == client.get(f"/api/player/{US}/p1").json()["player"]


def test_empty_selection_and_unknowns(client):
    none = client.get(f"/api/player/{US}/p1", params={"patches": "none"})
    assert none.status_code == 200
    assert none.json() == {"player": None, "agents": [], "guns": [], "types": [], "opening": None, "patches": []}
    assert client.get(f"/api/player/{US}/nobody").status_code == 404
    assert client.get("/api/player/999/p1").status_code == 404
    assert client.get(f"/api/player/{THEM}/p1").status_code == 404       # p1 doesn't play for them


def test_gun_types_cover_every_buyable_gun():
    for g in ("classic", "shorty", "frenzy", "ghost", "sheriff", "bandit", "stinger", "spectre", "bucky", "judge",
              "bulldog", "guardian", "phantom", "vandal", "marshal", "outlaw", "operator", "ares", "odin"):
        assert q_player.gun_type(g) != "other", g
    assert q_player.gun_type(None) == "other" and q_player.gun_type("melee") == "other"


@pytest.mark.skipif(not db.DB_PATH.exists(), reason="no pipeline/out/recon.duckdb (run make db)")
def test_matches_team_stats_on_real_data(monkeypatch):
    """On the real database the profile agrees with /api/stats (the Players tab) for every player of a team."""
    store = api.Store()
    if store.con is None:
        pytest.skip(store.open_error or "database not available")
    monkeypatch.setattr(api, "store", store)
    try:
        c = TestClient(api.app)
        tid = next(iter(store.base()["by_team"]))
        stats = c.get(f"/api/stats/{tid}").json()
        for p in stats["players"]:
            d = c.get(f"/api/player/{tid}/{p['id']}").json()
            assert (d["player"]["maps"], d["player"]["rounds"], d["player"]["k"], d["player"]["d"]) == \
                   (p["maps"], p["rounds"], p["k"], p["d"])
            assert (d["opening"]["fk"], d["opening"]["fd"], d["player"]["adr"]) == (p["fk"], p["fd"], p["adr"])
            assert sum(g["kills"] for g in d["guns"]) == p["k"]
            ops = next((g for g in d["guns"] if g["gun"] == "operator"), None)
            assert (ops["kills"] if ops else 0) == p["op_kills"] and (ops["held_rounds"] if ops else 0) == p["op_rounds"]
    finally:
        store.con.close()
