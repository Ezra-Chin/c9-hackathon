"""Tests for the player profile endpoint, GET /api/player/{team}/{player} (pipeline/queries/player.py + api.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

The API gets a tiny in-memory match database (two maps on two patches, a few rounds written by hand; see
conftest.py: PLAYER_MAPS, PLAYER_KILLS, PLAYER_ROUNDS), so the numbers below can be checked by eye. The last test
compares with /api/stats on the real database; it is skipped in the test run (conftest points RECON_DB away
from the real data).
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import api
import db
from conftest import THEM, US
from queries import player as q_player


@pytest.fixture()
def client(player_client) -> TestClient:
    return player_client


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


def test_main_gun_and_kills_per_round(client, monkeypatch):
    assert q_player.main_gun(["shorty", "vandal"]) == "vandal"          # a sidearm next to a primary isn't the main
    assert q_player.main_gun(["sheriff", "bucky"]) == "bucky" and q_player.main_gun(["classic"]) == "classic"
    assert q_player.main_gun([]) is None and q_player.main_gun(["melee"]) is None
    monkeypatch.setattr(q_player, "MIN_ROUNDS", 1)                      # the fixture has 5 rounds (the API caches)
    guns = {g["gun"]: g for g in client.get(f"/api/player/{US}/p1").json()["guns"]}
    v, op, cl = guns["vandal"], guns["operator"], guns["classic"]
    assert (v["main_rounds"], v["main_kills"], v["kpr_main"]) == (3, 2, 0.67)
    assert (op["main_rounds"], op["kpr_main"]) == (1, 1.0)
    # one rule for every gun: kills while held / rounds held, sidearms included (#79: Shorty vs Bucky)
    assert (v["held_rounds"], v["kpr"]) == (3, 0.67) and op["kpr"] == 1.0
    assert (cl["held_rounds"], cl["main_rounds"], cl["kpr"]) == (4, 0, 0.0)            # only ever a sidearm
    assert (guns["sheriff"]["held_rounds"], guns["sheriff"]["kpr"]) == (0, None)       # picked up, never held


def test_kills_per_round_needs_min_rounds(client):
    guns = {g["gun"]: g for g in client.get(f"/api/player/{US}/p1").json()["guns"]}
    assert all(g["kpr"] is None for g in guns.values() if g["held_rounds"] < q_player.MIN_ROUNDS)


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
