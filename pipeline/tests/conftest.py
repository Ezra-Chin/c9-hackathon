"""Shared fixtures for the API tests: fake match databases written by hand, so no test ever needs (or touches) the
real data in pipeline/out/ or the GRID folder.

Two fake databases:

    player_client   the tiny in-memory database test_player_api.py uses (a few tables filled row by row)
    client          a real Recon database file in a temporary folder, built from a small GRID match feed this file
                    writes (match_files) and loaded with ingest.load_one(), exactly like an upload / `make db`

The fake match (series 9001, teams "1" Us and "2" Them; see MATCH below):

    map 1  Haven, patch 12.07, Us win 13-3. Us attack rounds 1-12, defend 13-16; Them win rounds 2, 5, 14.
    map 2  Lotus, patch 12.08, Them win 13-5. Us defend rounds 1-12, attack 13-18; Us win rounds 1-5.
    every round: one kill, the round winner's first player (p1 / e1) kills the loser's (e1 / p1) with a Vandal
                 (Us' 5 kills on Lotus: the Operator), after 150 damage with that gun; Us' Killjoy (p4) casts
                 Nanoswarm once in the buy phase (with an ability-supplement row, so the Utility tab has a
                 position); in every round Us win on attack p1 plants the spike.
    buys: rounds 1 and 13 are pistols (800 a player, Classic), every other round both teams full buy (4500, Vandal).
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

import duckdb
import pytest
from fastapi.testclient import TestClient

# Safety net: point the default database files at a folder that is never real data, before api / db are imported.
_SAFE = Path(tempfile.mkdtemp(prefix="recon-tests-"))
os.environ["RECON_DB"] = str(_SAFE / "recon.duckdb")
os.environ["RECON_PLAYBOOK_DB"] = str(_SAFE / "playbook.duckdb")

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))   # pipeline/ (scripts import each other by name)

import api  # noqa: E402
import db  # noqa: E402
import ingest  # noqa: E402
import playbook_api  # noqa: E402
from playbook_db import PlaybookDB  # noqa: E402

US, THEM = "1", "2"
ROSTER = [("p1", "alpha", "jett"), ("p2", "bravo", "sova"), ("p3", "charlie", "omen"), ("p4", "delta", "killjoy"),
          ("p5", "echo", "kayo")]
FOES = [("e1", "foe1", "raze"), ("e2", "foe2", "fade"), ("e3", "foe3", "viper"), ("e4", "foe4", "cypher"),
        ("e5", "foe5", "breach")]


# ================================================================ the in-memory database of test_player_api.py

def summary(gid, mp, date, patch, winner, rounds, agent="jett"):
    us = [{"id": i, "name": n, "agent": agent if i == "p1" else a} for i, n, a in ROSTER]
    return {"game_id": gid, "map": mp, "date": date, "patch": patch, "winner": winner, "series_id": f"s{gid}",
            "game_number": 1, "round_log": rounds,
            "teams": [{"id": US, "name": "Us", "players": us},
                      {"id": THEM, "name": "Them", "players": [{"id": i, "name": n, "agent": a} for i, n, a in FOES]}]}


ATK, DEF = {US: "attacker", THEM: "defender"}, {US: "defender", THEM: "attacker"}
PLAYER_MAPS = [
    # g1, Haven, patch 12.07, won; p1 on Jett
    summary("g1", "haven", "2026-01-01T00:00:00Z", "12.07", US,
            [(1, US, ATK), (2, THEM, ATK), (3, US, DEF)]),
    # g2, Lotus, patch 12.08, lost; p1 on Raze
    summary("g2", "lotus", "2026-02-01T00:00:00Z", "12.08", THEM,
            [(1, THEM, DEF), (2, US, DEF)], agent="raze"),
]
# (game, round, killer, victim, weapon, killer team, victim team, team kill)
PLAYER_KILLS = [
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


def make_player_con() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE games (game_id VARCHAR, valid BOOLEAN)")
    con.execute("CREATE TABLE rounds (game_id VARCHAR, round_number INTEGER, counted BOOLEAN)")
    con.execute("""CREATE TABLE kills (game_id VARCHAR, round_number INTEGER, kill_no INTEGER, occurred_at INTEGER,
                   killer_id VARCHAR, victim_id VARCHAR, weapon VARCHAR, killer_team_id VARCHAR,
                   victim_team_id VARCHAR, team_kill BOOLEAN)""")
    con.execute("""CREATE TABLE player_rounds (game_id VARCHAR, round_number INTEGER, player_id VARCHAR,
                   damage INTEGER, guns VARCHAR[])""")
    for m in PLAYER_MAPS:
        con.execute("INSERT INTO games VALUES (?, true)", [m["game_id"]])
        for n, *_ in m["round_log"]:
            con.execute("INSERT INTO rounds VALUES (?, ?, true)", [m["game_id"], n])
    for i, (g, n, k, v, w, kt, vt, tk) in enumerate(PLAYER_KILLS):
        con.execute("INSERT INTO kills VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [g, n, i, i, k, v, w, kt, vt, tk])
    for row in PLAYER_ROUNDS:
        con.execute("INSERT INTO player_rounds VALUES (?, ?, ?, ?, ?)", list(row))
    return con


# ================================================================ a small GRID match feed, written by hand

SID = "9001"
TOURNAMENT = "Test Cup - Stage 1 2026 (Group Stage: Group A)"
HAVEN_POS = {"x": 3100.0, "y": -4683.0, "z": 300.0}     # near Haven "A Garden"
LOTUS_POS = {"x": 7735.0, "y": 5557.0, "z": 232.0}      # near Lotus "A Site"
# (game id, map (lower-case, like GRID), patch, start, winner, Us' side in round 1, rounds, rounds Them win,
#  position of every event)
MATCH = [
    ("g-haven", "haven", "12.07", "2026-03-01T18:00:00", US, "attacker", 16, {2, 5, 14}, HAVEN_POS),
    ("g-lotus", "lotus", "12.08", "2026-03-01T20:00:00", THEM, "defender", 18, set(range(6, 19)), LOTUS_POS),
]


def _iso(t: datetime) -> str:
    return t.strftime("%Y-%m-%dT%H:%M:%S.") + f"{t.microsecond // 1000:03d}Z"


def _game_state(gid, number, map_name, patch, start, sides=None, buy=None, score=None) -> dict:
    """GRID's full state of one game: teams, players with agent (and loadout at buy end), sides, score."""
    def player(pid, name, agent):
        p = {"id": pid, "name": name, "character": {"name": agent}}
        if buy:
            loadout, items = buy
            p.update({"loadoutValue": loadout, "money": 200, "inventory": {"items": [{"id": i} for i in items]}})
        return p

    teams = []
    for tid, name, roster in ((US, "Us", ROSTER), (THEM, "Them", FOES)):
        t = {"id": tid, "name": name, "players": [player(*p) for p in roster]}
        if sides:
            t["side"] = sides[tid]
        if score:
            t["score"] = score[tid]
        teams.append(t)
    return {"id": gid, "sequenceNumber": number, "map": {"name": map_name}, "startedAt": _iso(start),
            "titleVersion": {"name": patch}, "teams": teams}


def match_feed(sid: str = SID, match: list[tuple] = MATCH) -> tuple[list[dict], list[dict]]:
    """(events feed envelopes, ability supplement rows) of the fake match (or of other maps, same shape as MATCH)."""
    envs: list[dict] = []
    sup: list[dict] = []
    n_ev = [0]

    def emit(t: datetime, ev: dict) -> None:
        n_ev[0] += 1
        ev.setdefault("id", f"ev{n_ev[0]}")
        envs.append({"seriesId": sid, "occurredAt": _iso(t), "events": [ev]})

    t0 = datetime(2026, 3, 1, 17, 55)
    emit(t0, {"type": "grid-started-feed", "seriesState": {}})
    emit(t0, {"type": "tournament-started-series", "actor": {"state": {"name": TOURNAMENT}}, "target": {},
              "seriesState": {}})
    for number, (gid, map_name, patch, start_s, winner, first_side, n_rounds, them_win, pos) in enumerate(match, 1):
        start = datetime.fromisoformat(start_s)
        lite = {"games": [{"id": gid}]}
        full = lambda **kw: {"format": "best-of-3", "startedAt": _iso(t0), "valid": True,   # noqa: E731
                             "games": [_game_state(gid, number, map_name, patch, start, **kw)]}
        emit(start, {"type": "series-started-game", "includesFullState": True, "seriesState": full(),
                     "actor": {}, "target": {"type": "game", "id": gid}})
        score = {US: 0, THEM: 0}
        for n in range(1, n_rounds + 1):
            t = start + timedelta(seconds=100 * n)
            us_side = first_side if n <= 12 else ("defender" if first_side == "attacker" else "attacker")
            sides = {US: us_side, THEM: "defender" if us_side == "attacker" else "attacker"}
            win = THEM if n in them_win else US
            killer, victim = ("e1", "p1") if win == THEM else ("p1", "e1")
            gun = "operator" if win == US and map_name == "lotus" else "vandal"
            emit(t, {"type": "game-started-round", "seriesState": lite,
                     "actor": {"state": _game_state(gid, number, map_name, patch, start, sides=sides)},
                     "target": {"state": {"sequenceNumber": n,
                                          "teams": [{"id": k, "side": v} for k, v in sides.items()]}}})
            cast_id = f"{gid}-cast-{n}"
            emit(t + timedelta(seconds=10), {
                "id": cast_id, "type": "player-used-ability", "seriesState": lite,
                "actor": {"id": "p4", "state": {"teamId": US, "side": us_side, "game": {"position": pos}}},
                "target": {"id": "nanoswarm"}})
            sup.append({"series_id": sid, "game_id": gid, "player_id": "p4", "grid_event_id": cast_id, "in_grid": True,
                        "ability": "nanoswarm", "slot": "GRENADE", "charges_consumed": 1, "quality": "ok",
                        "occurred_at": _iso(t + timedelta(seconds=10)),
                        "interpolated": {"position": pos, "view": {"x": 1.0, "y": 0.0, "z": 0.0}}})
            buy = (800, ["classic"]) if n in (1, 13) else (4500, ["classic", "vandal", "heavyshield"])
            emit(t + timedelta(seconds=30), {
                "type": "round-ended-freezetime", "includesFullState": True,
                "seriesState": full(sides=sides, buy=buy), "actor": {}, "target": {}})
            if win == US and us_side == "attacker":
                emit(t + timedelta(seconds=40), {
                    "type": "player-completed-plantBomb", "seriesState": lite,
                    "actor": {"id": "p1", "state": {"teamId": US, "game": {"position": pos}}}, "target": {}})
            emit(t + timedelta(seconds=49), {
                "type": "player-damaged-player", "seriesState": lite,
                "actor": {"id": killer, "state": {"game": {"position": pos}},
                          "stateDelta": {"game": {"damageDealt": 150,
                                                  "damageDealtSources": [{"source": {"name": gun}}]}}},
                "target": {"id": victim, "state": {"game": {"position": pos}}}})
            emit(t + timedelta(seconds=50), {
                "type": "player-killed-player", "seriesState": lite,
                "actor": {"id": killer, "state": {"game": {"position": pos}},
                          "stateDelta": {"game": {"weaponKills": {gun: 1}}, "round": {}}},
                "target": {"id": victim, "state": {"game": {"position": pos}}}})
            score[win] += 1
            emit(t + timedelta(seconds=90), {
                "type": "team-won-round", "seriesState": lite,
                "actor": {"id": win, "state": {"side": sides[win], "round": {"winType": "opponentEliminated"}},
                          "stateDelta": {"round": {"winType": "opponentEliminated"}}},
                "target": {"state": {"sequenceNumber": n}}})
            emit(t + timedelta(seconds=95), {
                "type": "game-ended-round", "seriesState": lite,
                "actor": {"state": _game_state(gid, number, map_name, patch, start, sides=sides, score=dict(score))},
                "target": {}})
        end = start + timedelta(seconds=100 * (n_rounds + 1))
        emit(end, {"type": "team-won-game", "seriesState": lite, "actor": {"id": winner}, "target": {"id": gid}})
    return envs, sup


def write_jsonl(path: Path, rows: list[dict]) -> Path:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    return path


def match_files(folder: Path, sid: str = SID, match: list[tuple] = MATCH) -> tuple[Path, Path]:
    """Write the fake match as GRID files: (events_{sid}_grid.jsonl, {sid}.jsonl)."""
    folder.mkdir(parents=True, exist_ok=True)
    envs, sup = match_feed(sid, match)
    return write_jsonl(folder / f"events_{sid}_grid.jsonl", envs), write_jsonl(folder / f"{sid}.jsonl", sup)


# ================================================================ fixtures

@pytest.fixture(autouse=True)
def no_real_paths(tmp_path, monkeypatch):
    """Every test: uploads, staging files and validation reports go to tmp_path, never to pipeline/out."""
    out = tmp_path / "out"
    out.mkdir()
    monkeypatch.setattr(api, "OUT", out)
    monkeypatch.setattr(api, "UPLOADS", out / "uploads")
    monkeypatch.setattr(ingest, "OUT", out)
    monkeypatch.setattr(ingest, "UPLOADS", out / "uploads")
    monkeypatch.setattr(ingest, "STAGING", out / "staging")
    monkeypatch.setattr(playbook_api, "_db", PlaybookDB(tmp_path / "playbook.duckdb"))
    monkeypatch.setattr(api.Store, "warm", lambda self, teams=(): None)   # no background threads in tests
    return out


@pytest.fixture(scope="session")
def match_db(tmp_path_factory) -> Path:
    """A Recon database file holding the fake match, loaded once for the whole test run (tests only read it)."""
    folder = tmp_path_factory.mktemp("match")
    events, supplement = match_files(folder / "files")
    path = folder / "recon.duckdb"
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(ingest, "OUT", folder)              # load_one's temp files + validation report
        con = db.connect(read_only=False, path=path)
        try:
            db.create_schema(con)
            con.execute("INSERT INTO db_info VALUES ('schema_version', ?)", [str(db.SCHEMA_VERSION)])
            report = ingest.load_one(con, events, supplement)
        finally:
            con.close()
    assert report["maps_loaded"] == 2, report
    return path


@pytest.fixture()
def store(match_db, monkeypatch) -> api.Store:
    """The API's store on the fake match database (read-only, like the real app)."""
    s = api.Store(match_db)
    assert s.con is not None, s.open_error
    monkeypatch.setattr(api, "store", s)
    yield s
    if s.con is not None:
        s.con.close()


@pytest.fixture()
def client(store) -> TestClient:
    """The real Recon app on the fake match database (no lifespan: nothing real is opened)."""
    return TestClient(api.app)


@pytest.fixture()
def empty_store(tmp_path, monkeypatch) -> api.Store:
    """The API's store on a database file that doesn't exist yet (a fresh clone before `make db`)."""
    s = api.Store(tmp_path / "out" / "recon.duckdb")
    monkeypatch.setattr(api, "store", s)
    yield s
    if s.con is not None:
        s.con.close()


@pytest.fixture()
def empty_client(empty_store) -> TestClient:
    return TestClient(api.app)


@pytest.fixture()
def player_client(tmp_path, monkeypatch) -> TestClient:
    """test_player_api.py's tiny in-memory database (only the tables the player profile reads)."""
    s = api.Store(tmp_path / "missing.duckdb")       # no file: nothing real is opened
    s.con = make_player_con()
    base = {"maps": PLAYER_MAPS, "by_date": PLAYER_MAPS, "by_team": {US: PLAYER_MAPS, THEM: PLAYER_MAPS},
            "team_bytes": {}, "index": [{"id": US, "name": "Us"}, {"id": THEM, "name": "Them"}], "order": {}}
    monkeypatch.setattr(s, "base", lambda: base)
    monkeypatch.setattr(api, "store", s)
    yield TestClient(api.app)
    s.con.close()
