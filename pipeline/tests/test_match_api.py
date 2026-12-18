"""Tests for GET /api/match/index and /api/match/{file} (api.py + queries/match.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

The fake match (conftest.py) is series 9001: game 1 Haven (Us 13-3), game 2 Lotus (Us 5-13).
"""
from __future__ import annotations

from conftest import THEM, US


# ---------------------------------------------------------------- /api/match/index

def test_match_index_shape(client):
    r = client.get("/api/match/index")
    assert r.status_code == 200
    d = r.json()
    assert isinstance(d["focusTeams"], list) and isinstance(d["games"], list)
    g = d["games"][0]
    for key, typ in (("file", str), ("seriesId", str), ("gameNumber", int), ("map", str), ("teams", list),
                     ("rounds", int), ("patch", str)):
        assert isinstance(g[key], typ), key


def test_match_index_lists_both_games_with_scores(client):
    games = {g["file"]: g for g in client.get("/api/match/index").json()["games"]}
    assert set(games) == {"9001_1.json", "9001_2.json"}
    haven = games["9001_1.json"]
    assert (haven["map"], haven["winner"], haven["rounds"], haven["patch"]) == ("Haven", US, 16, "12.07")
    assert {t["id"]: t["score"] for t in haven["teams"]} == {US: 13, THEM: 3}
    assert games["9001_2.json"]["rounds"] == 18


def test_match_index_without_a_database_is_empty(empty_client):
    r = empty_client.get("/api/match/index")
    assert r.status_code == 200 and r.json()["games"] == []


# ---------------------------------------------------------------- /api/match/{file}

def test_match_game_shape(client):
    r = client.get("/api/match/9001_1.json")
    assert r.status_code == 200
    d = r.json()
    assert d["seriesId"] == "9001" and d["gameNumber"] == 1 and d["gameId"] == "g-haven"
    assert d["map"]["name"] == "Haven" and d["patch"] == "12.07"
    assert isinstance(d["rounds"], list)


def test_match_game_has_every_round(client):
    assert len(client.get("/api/match/9001_1.json").json()["rounds"]) == 16
    assert len(client.get("/api/match/9001_2.json").json()["rounds"]) == 18


def test_match_unknown_game_number_returns_404(client):
    assert client.get("/api/match/9001_9.json").status_code == 404


def test_match_unknown_series_returns_404(client):
    assert client.get("/api/match/4242_1.json").status_code == 404


def test_match_malformed_file_name_returns_404(client):
    assert client.get("/api/match/nope").status_code == 404
    assert client.get("/api/match/9001_x.json").status_code == 404


def test_match_game_without_a_database_returns_404(empty_client):
    assert empty_client.get("/api/match/9001_1.json").status_code == 404


# ---------------------------------------------------------------- bonus rounds (economy.is_bonus)

def bonus_rounds(client, file):
    return sorted((r["n"], tid) for r in client.get(f"/api/match/{file}").json()["rounds"]
                  for tid, e in (r.get("economy") or {}).items() if e["bonus"])


def test_bonus_is_round_3_or_15_after_winning_pistol_and_conversion(client):
    # Lotus: Us win rounds 1-5 (pistol + conversion -> round 3), Them win 6-18 (13 + 14 -> round 15)
    assert bonus_rounds(client, "9001_2.json") == [(3, US), (15, THEM)]
    # Haven: Us win round 1 but lose 2 (and win 13, lose 14): no bonus round for anyone
    assert bonus_rounds(client, "9001_1.json") == []


def test_bonus_does_not_replace_the_round_type(client):
    r3 = client.get("/api/match/9001_2.json").json()["rounds"][2]
    assert r3["n"] == 3 and r3["economy"][US] == {"type": "full", "avg": 4500, "bonus": True}


def test_is_bonus_rule():
    from economy import classify_rounds, is_bonus
    w = {1: "a", 2: "a", 3: "b", 13: "b", 14: "a", 15: "a"}
    assert is_bonus(3, w, "a") and not is_bonus(3, w, "b")
    assert not is_bonus(15, w, "a") and not is_bonus(2, w, "a") and not is_bonus(4, w, "a")
    out = classify_rounds({3: {"a": [4500, 0, 5, 0]}}, w)
    assert out[3]["a"] == {"type": "eco", "avg": 900, "bonus": True}     # a flag on top of the type
