"""Tests for GET /api/health, /api/meta, /api/teams/{tid} and /api/stats/{tid} (api.py + queries/team.py, stats.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

The fake match is described in conftest.py: Us (team 1) beat Them 13-3 on Haven and lost 5-13 on Lotus, and every
round has one kill, by the round winner's p1 / e1.
"""
from __future__ import annotations

from conftest import THEM, US


# ---------------------------------------------------------------- /api/health

def test_health_reports_the_test_database(client, match_db):
    d = client.get("/api/health").json()
    assert d["ok"] is True and d["has_data"] is True and d["error"] is None
    assert d["database"] == str(match_db) and d["teams"] == 2
    assert isinstance(d["version"], int)


def test_health_without_a_database_is_ok_with_no_data(empty_client):
    r = empty_client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["has_data"] is False and r.json()["teams"] == 0


# ---------------------------------------------------------------- /api/meta

def test_meta_lists_both_teams_with_their_record(client):
    r = client.get("/api/meta")
    assert r.status_code == 200
    d = r.json()
    assert isinstance(d["maps"], dict) and "haven" in d["maps"]
    teams = {t["id"]: t for t in d["teams"]}
    assert set(teams) == {US, THEM}
    us = teams[US]
    assert us["name"] == "Us" and isinstance(us["maps"], int)
    assert (us["maps"], us["series"]) == (2, 1)
    assert us["record"] == {"won": 1, "lost": 1, "win_pct": 50.0}     # won Haven, lost Lotus


def test_meta_without_a_database_has_no_teams(empty_client):
    r = empty_client.get("/api/meta")
    assert r.status_code == 200 and r.json()["teams"] == []


# ---------------------------------------------------------------- /api/teams/{tid}

def test_team_overview_shape_and_sample(client):
    r = client.get(f"/api/teams/{US}")
    assert r.status_code == 200
    d = r.json()
    assert d["team"]["id"] == US and d["team"]["name"] == "Us"
    assert d["sample"]["maps"] == 2 and d["sample"]["rounds"] == 16 + 18
    assert isinstance(d["map_pool"], list) and isinstance(d["record"], dict)


def test_team_map_pool_side_win_rates(client):
    pool = {m["map"]: m for m in client.get(f"/api/teams/{US}").json()["map_pool"]}
    # Haven: Us attack rounds 1-12 and lose 2 and 5 (10/12); defend 13-16 and lose 14 (3/4)
    assert pool["haven"]["attack"] == {"played": 12, "won": 10, "pct": 83.3}
    assert pool["haven"]["defense"] == {"played": 4, "won": 3, "pct": 75.0}
    # Lotus: Us defend rounds 1-12 and win 1-5 (5/12), attack 13-18 and win none
    assert (pool["lotus"]["defense"]["won"], pool["lotus"]["attack"]["won"]) == (5, 0)
    assert (pool["haven"]["won"], pool["lotus"]["won"]) == (1, 0)


def test_team_unknown_team_returns_404(client):
    r = client.get("/api/teams/999")
    assert r.status_code == 404 and "team 999" in r.json()["detail"]


def test_team_without_a_database_returns_404(empty_client):
    assert empty_client.get(f"/api/teams/{US}").status_code == 404


# ---------------------------------------------------------------- /api/stats/{tid}

def test_stats_shape(client):
    r = client.get(f"/api/stats/{US}")
    assert r.status_code == 200
    d = r.json()
    assert d["team"]["id"] == US
    assert d["sample"]["maps"] == 2 and d["sample"]["rounds"] == 34
    assert isinstance(d["players"], list) and len(d["players"]) == 5
    assert isinstance(d["weapons"], dict) and "operator" in d["weapons"]
    p = d["players"][0]
    for key, typ in (("id", str), ("name", str), ("k", int), ("d", int), ("rounds", int)):
        assert isinstance(p[key], typ), key


def test_stats_player_numbers_from_the_fake_match(client):
    players = {p["id"]: p for p in client.get(f"/api/stats/{US}").json()["players"]}
    p1 = players["p1"]
    # p1 gets the kill in every round Us win (13 + 5) and dies in every round they lose (3 + 13)
    assert (p1["k"], p1["d"], p1["fk"], p1["fd"]) == (18, 16, 18, 16)
    assert p1["op_kills"] == 5                       # the 5 Lotus kills are with the Operator
    assert players["p2"]["k"] == 0 and players["p2"]["d"] == 0


def test_stats_first_contact_by_round_type(client):
    # per-patch first contact split by Us' round type; Lotus (patch 12.08): Us defend 1-12, win 1-5, every round
    # has one kill by the winner's p1, rounds 1 + 13 are pistols, the rest full buys, round 3 is Us' bonus round
    s = client.get(f"/api/stats/{US}").json()["by_patch"]["12.08"]
    fcrt = s["fcrt"]
    assert set(fcrt) == {"pistol", "full", "bonus"}
    pis = fcrt["pistol"]["lotus"]
    assert (pis["defender"]["contacts"], pis["defender"]["fk"]) == (1, 1)     # round 1, won
    assert (pis["attacker"]["contacts"], pis["attacker"]["fk"]) == (1, 0)     # round 13, lost
    bonus = fcrt["bonus"]["lotus"]
    assert list(bonus) == ["defender"] and (bonus["defender"]["contacts"], bonus["defender"]["fk"]) == (1, 1)
    # the four round types add up to the All numbers; bonus is extra
    for side in ("attacker", "defender"):
        for k in ("rounds", "contacts", "fk", "fd", "wfk", "wfd"):
            four = sum(fcrt[rt]["lotus"].get(side, {}).get(k, 0) for rt in fcrt if rt != "bonus")
            assert four == s["fc"]["lotus"][side][k], (side, k)


def test_stats_unknown_team_returns_404(client):
    assert client.get("/api/stats/999").status_code == 404


def test_stats_without_a_database_returns_404(empty_client):
    assert empty_client.get(f"/api/stats/{US}").status_code == 404
