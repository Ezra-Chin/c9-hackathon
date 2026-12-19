"""Tests for GET /api/utility/{tid}, /api/utility/{tid}/{file} and /api/utility/{tid}/{file}/points
(api.py + queries/utility.py).

Run:  make test   (or  .venv/bin/python -m pytest pipeline/tests -q)

In the fake match (conftest.py) Us' Killjoy (p4) casts Nanoswarm once in every round: 16 casts on Haven (12 on
attack, 4 on defence) and 18 on Lotus (12 on defence, 6 on attack).
"""
from __future__ import annotations

from conftest import THEM, US


def entries(client, tid=US) -> dict:
    return {e["file"]: e for e in client.get(f"/api/utility/{tid}").json()["entries"]}


# ---------------------------------------------------------------- /api/utility/{tid}

def test_utility_index_shape(client):
    r = client.get(f"/api/utility/{US}")
    assert r.status_code == 200
    d = r.json()
    assert d["team"]["id"] == US and isinstance(d["entries"], list) and d["entries"]
    e = d["entries"][0]
    for key, typ in (("file", str), ("map", str), ("agent", str), ("casts", int), ("rounds", dict)):
        assert isinstance(e[key], typ), key


def test_utility_index_counts_killjoy_casts(client):
    e = entries(client)
    assert e["haven_killjoy.json"]["casts"] == 16
    assert e["haven_killjoy.json"]["rounds"] == {"attacker": 12, "defender": 4}
    assert e["lotus_killjoy.json"]["casts"] == 18


def test_utility_index_lists_every_agent_played(client):
    # every role, not just sentinels / controllers: Jett (duelist), Sova + KAY/O (initiators), Omen, Killjoy
    agents = {e["agent"] for e in entries(client).values() if e["map"] == "haven"}
    assert agents == {"jett", "sova", "omen", "killjoy", "kayo"}
    assert {e["agent"] for e in entries(client, THEM).values()} == {"raze", "fade", "viper", "cypher", "breach"}


def test_utility_index_unknown_team_returns_404(client):
    assert client.get("/api/utility/999").status_code == 404


# ---------------------------------------------------------------- /api/utility/{tid}/{file}

def test_utility_summary_shape_and_casts(client):
    r = client.get(f"/api/utility/{US}/haven_killjoy.json")
    assert r.status_code == 200
    d = r.json()
    assert d["agent"] == "killjoy" and d["team"]["id"] == US
    assert isinstance(d["abilities"], dict) and isinstance(d["games"], list)
    assert d["sample"]["casts_used"] == 16 and d["sample"]["maps"] == 1
    assert set(d["abilities"]["nanoswarm"]) == {"attacker", "defender"}


def test_utility_unknown_file_returns_404(client):
    assert client.get(f"/api/utility/{US}/nope.json").status_code == 404


def test_utility_other_teams_file_returns_404(client):
    assert client.get(f"/api/utility/{THEM}/haven_killjoy.json").status_code == 404   # Them have no Killjoy


def test_utility_unknown_team_returns_404(client):
    assert client.get("/api/utility/999/haven_killjoy.json").status_code == 404


# ---------------------------------------------------------------- /api/utility/{tid}/{file}/points

def test_utility_points_one_dot_per_cast(client):
    r = client.get(f"/api/utility/{US}/haven_killjoy.json/points")
    assert r.status_code == 200
    pts = r.json()["points"]["nanoswarm"]
    assert (len(pts["attacker"]), len(pts["defender"])) == (12, 4)
    x, y, setup, round_type, game, bonus = pts["attacker"][0]
    assert 0 <= x <= 1 and 0 <= y <= 1 and setup in (0, 1)
    assert isinstance(round_type, str) and game == "9001_1" and bonus == 0


def test_utility_setup_is_one_number(client):
    # the Setup card, the read and the dot colors all use one definition (buy phase or the first 15 s)
    for f in entries(client, US):
        d = client.get(f"/api/utility/{US}/{f}").json()
        pts = client.get(f"/api/utility/{US}/{f}/points").json()["points"]
        for ability, sides in d["abilities"].items():
            for side, s in sides.items():
                dots = pts[ability][side]
                assert round(100 * sum(p[2] for p in dots) / len(dots), 1) == round(s["setup_pct"], 1)
                if 0 < s["setup_pct"] < 100:
                    assert f"{s['setup_pct']:.0f}% set up in the buy phase or the first 15 s" in s["read"]
                assert "before the round starts" not in s["read"]


def test_utility_bonus_rounds(client):
    # Lotus: Us defend rounds 1-12 and win 1-5, so round 3 is Us' only bonus round (one Nanoswarm in it)
    d = client.get(f"/api/utility/{US}/lotus_killjoy.json").json()
    assert d["sample"]["rounds_by_type"]["bonus"] == {"defender": 1}
    assert d["sample"]["casts_by_type"]["bonus"] == 1
    assert d["by_round_type"]["bonus"]["nanoswarm"]["defender"]["casts"] == 1
    # bonus is extra: the four round types still add up to all rounds
    four = sum(v.get("defender", 0) for k, v in d["sample"]["rounds_by_type"].items() if k != "bonus")
    assert four == d["sample"]["rounds"]["defender"] == 12
    (g,) = d["games"]
    assert g["rounds"]["bonus"] == {"defender": 1} and d["per_game"][g["key"]]["nanoswarm"]["defender"]["bonus"][0] == 1
    # Haven: Us lose round 2 and round 14, so no bonus round
    assert "bonus" not in client.get(f"/api/utility/{US}/haven_killjoy.json").json()["sample"]["rounds_by_type"]


def test_utility_read_names_a_spot_in_the_top_region(client):
    # "46% from the A site area, most often near C Main" contradicted itself: the spot must be in that region
    for tid in (US, THEM):
        for f in entries(client, tid):
            d = client.get(f"/api/utility/{tid}/{f}").json()
            for sides in d["abilities"].values():
                for s in sides.values():
                    top = s["regions"][0]["region"]
                    named = [sp for sp in s["spots"] if f"near {sp['label']} (" in s["read"]]
                    assert all(sp["region"] == top for sp in named), s["read"]
            for per_ability in d["by_round_type"].values():
                for sides in per_ability.values():
                    assert all("region" in sp for s in sides.values() for sp in s["spots"])


def test_utility_spots_have_distinct_names(client):
    # two rows both reading "C Main, toward C Bend" looked like a bug: same name + toward = one spot
    for tid in (US, THEM):
        for f in entries(client, tid):
            d = client.get(f"/api/utility/{tid}/{f}").json()
            summaries = [s for sides in d["abilities"].values() for s in sides.values()]
            summaries += [s for per in d["by_round_type"].values() for sides in per.values() for s in sides.values()]
            for s in summaries:
                names = [(sp["label"], sp["toward"]) for sp in s["spots"]]
                assert len(names) == len(set(names)), names
                assert sum(sp["count"] for sp in s["spots"]) <= s["casts"]


def test_utility_points_unknown_file_returns_404(client):
    assert client.get(f"/api/utility/{US}/nope.json/points").status_code == 404


def test_utility_points_unknown_team_returns_404(client):
    assert client.get("/api/utility/999/haven_killjoy.json/points").status_code == 404
