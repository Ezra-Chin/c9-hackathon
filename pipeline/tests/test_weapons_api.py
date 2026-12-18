"""Tests for GET /api/weapons/{gun}/{tid} (api.py + queries/stats.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

Only the guns of the Weapons tab are served (queries/stats.WEAPONS: operator, odin, outlaw, marshal). In the fake
match (conftest.py) Us' p1 gets 5 Operator kills, on Lotus rounds 1-5 (Us on defence); Them never use one.
"""
from __future__ import annotations

from conftest import THEM, US


def test_weapon_shape(client):
    r = client.get(f"/api/weapons/operator/{US}")
    assert r.status_code == 200
    d = r.json()
    assert d["team"] == US and d["weapon"] == "operator" and isinstance(d["kills"], list)
    k = d["kills"][0]
    for key, typ in (("map", str), ("p", str), ("side", str), ("round", int), ("fb", bool), ("kxy", list)):
        assert isinstance(k[key], typ), key


def test_weapon_operator_kills_from_the_fake_match(client):
    kills = client.get(f"/api/weapons/operator/{US}").json()["kills"]
    assert len(kills) == 5
    assert {(k["map"], k["p"], k["v"], k["side"]) for k in kills} == {("lotus", "p1", "e1", "defender")}
    assert sorted(k["round"] for k in kills) == [1, 2, 3, 4, 5]


def test_weapon_team_without_kills_has_an_empty_list(client):
    r = client.get(f"/api/weapons/operator/{THEM}")
    assert r.status_code == 200 and r.json()["kills"] == []


def test_weapon_unknown_gun_returns_404(client):
    assert client.get(f"/api/weapons/nope/{US}").status_code == 404


def test_weapon_gun_not_on_the_weapons_tab_returns_404(client):
    assert client.get(f"/api/weapons/vandal/{US}").status_code == 404


def test_weapon_unknown_team_returns_404(client):
    assert client.get("/api/weapons/operator/999").status_code == 404
