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
