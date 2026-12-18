"""Tests for GET /api/insights/{tid}, /api/spike/{tid} (insights_api.py) and /api/player/{tid}/{pid} on a
loaded match (api.py + queries/insights.py, spike.py, player.py). test_player_api.py covers the player profile in
detail on its own hand-written tables.

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

The fake match (conftest.py): Haven on patch 12.07 (Us win 13-3), Lotus on patch 12.08 (Us lose 5-13). p1 plants
the spike in every round Us win on attack: 10 times on Haven (rounds 1-12 minus 2 and 5), never on Lotus.
"""
from __future__ import annotations

from conftest import THEM, US


# ---------------------------------------------------------------- /api/insights/{tid}

def test_insights_shape(client):
    r = client.get(f"/api/insights/{US}")
    assert r.status_code == 200
    d = r.json()
    assert d["team"] == US and d["patches"] is None
    assert isinstance(d["findings"], list) and isinstance(d["candidates"], int)
    assert isinstance(d["rules"]["min_n"], dict) and d["maps"] == 2


def test_insights_league_baseline_from_the_fake_match(client):
    haven = client.get(f"/api/insights/{US}").json()["baseline"]["maps"]["haven"]
    # attackers win 11 of Haven's 16 rounds (Us 10 of 12, Them 1 of 4)
    assert haven["attacker"]["win_pct"] == 68.8 and haven["defender"]["win_pct"] == 31.2


def test_insights_patch_filter(client):
    d = client.get(f"/api/insights/{US}", params={"patches": "12.07"}).json()
    assert d["patches"] == ["12.07"]
    assert list(d["baseline"]["maps"]) == ["haven"]          # Lotus was played on 12.08


def test_insights_unknown_team_returns_404(client):
    assert client.get("/api/insights/999").status_code == 404


def test_insights_without_a_database_returns_404(empty_client):
    assert empty_client.get(f"/api/insights/{US}").status_code == 404


# ---------------------------------------------------------------- /api/spike/{tid}

def test_spike_shape(client):
    r = client.get(f"/api/spike/{US}")
    assert r.status_code == 200
    d = r.json()
    assert d["team"] == US and d["round_type"] is None and set(d["maps"]) == {"haven", "lotus"}
    attack = d["maps"]["haven"]["attack"]
    for key, typ in (("rounds", int), ("plants", int), ("plant_rate", dict), ("sites", list), ("zones", list)):
        assert isinstance(attack[key], typ), key
    assert d["settings"]["round_types"] == ["pistol", "eco", "force", "full"]


def test_spike_plants_from_the_fake_match(client):
    haven = client.get(f"/api/spike/{US}").json()["maps"]["haven"]
    assert (haven["attack"]["rounds"], haven["attack"]["plants"]) == (12, 10)
    assert haven["attack"]["plant_rate"]["pct"] == 83.3
    assert (haven["attack"]["post_plant"]["k"], haven["attack"]["post_plant"]["n"]) == (10, 10)
    assert [s["site"] for s in haven["attack"]["sites"]] == ["A"]
    assert (haven["defense"]["rounds"], haven["defense"]["opp_plants"]) == (4, 0)


def test_spike_patch_filter(client):
    d = client.get(f"/api/spike/{US}", params={"patches": "12.07"}).json()
    assert d["patches"] == ["12.07"] and list(d["maps"]) == ["haven"]


def test_spike_round_type_filter(client):
    attack = client.get(f"/api/spike/{US}", params={"rt": "full"}).json()["maps"]["haven"]["attack"]
    assert (attack["rounds"], attack["plants"]) == (11, 9)          # round 1 (a pistol, won + planted) left out


def test_spike_bonus_filter(client):
    # Us' only bonus round: Lotus round 3 (won pistol + conversion), on defense; none on Haven
    d = client.get(f"/api/spike/{US}", params={"rt": "bonus"}).json()
    assert d["round_type"] == "bonus" and list(d["maps"]) == ["lotus"]
    lotus = d["maps"]["lotus"]
    assert (lotus["attack"]["rounds"], lotus["defense"]["rounds"]) == (0, 1)
    # Them: Lotus round 15 (won 13 + 14), defending
    them = client.get(f"/api/spike/{THEM}", params={"rt": "bonus"}).json()["maps"]["lotus"]
    assert (them["attack"]["rounds"], them["defense"]["rounds"]) == (0, 1)


def test_spike_round_counts(client):
    # sample sizes for the round type buttons: the same whatever rt is, attack + defense rounds per map
    d = client.get(f"/api/spike/{US}").json()
    haven = d["round_counts"]["haven"]
    assert set(haven) == {"all", "pistol", "eco", "force", "full", "bonus"}
    assert haven["all"] == 12 + 4                                   # attack + defense rounds on Haven
    assert sum(haven[t] for t in ("pistol", "eco", "force", "full")) == haven["all"]   # bonus is never in All
    assert haven["bonus"] == 0 and d["round_counts"]["lotus"]["bonus"] == 1
    for rt in ("full", "bonus", "eco"):
        assert client.get(f"/api/spike/{US}", params={"rt": rt}).json()["round_counts"] == d["round_counts"], rt
    full = client.get(f"/api/spike/{US}", params={"rt": "full"}).json()["maps"]["haven"]
    assert haven["full"] == full["attack"]["rounds"] + full["defense"]["rounds"]
    assert list(client.get(f"/api/spike/{US}", params={"patches": "12.07"}).json()["round_counts"]) == ["haven"]


def test_spike_unknown_round_type_means_every_round(client):
    d = client.get(f"/api/spike/{US}", params={"rt": "bogus"})
    assert d.status_code == 200 and d.json()["round_type"] is None
    assert d.json()["maps"]["haven"]["attack"]["plants"] == 10


def test_spike_unknown_team_returns_404(client):
    assert client.get("/api/spike/999").status_code == 404


# ---------------------------------------------------------------- /api/player/{tid}/{pid}

def test_player_profile_from_the_fake_match(client):
    r = client.get(f"/api/player/{US}/p1")
    assert r.status_code == 200
    p = r.json()["player"]
    assert (p["maps"], p["rounds"], p["k"], p["d"]) == (2, 34, 18, 16)
    assert p["adr"] == round(18 * 150 / 34, 1)                       # 150 damage before every kill


def test_player_patch_filter(client):
    p = client.get(f"/api/player/{US}/p1", params={"patches": "12.07"}).json()["player"]
    assert (p["maps"], p["rounds"], p["k"], p["d"]) == (1, 16, 13, 3)


def test_player_unknown_player_returns_404(client):
    assert client.get(f"/api/player/{US}/nobody").status_code == 404
    assert client.get(f"/api/player/{THEM}/p1").status_code == 404


def test_player_unknown_team_returns_404(client):
    assert client.get("/api/player/999/p1").status_code == 404
