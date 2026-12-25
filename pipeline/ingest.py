"""Recon pipeline, step 1: read every GRID match file ONCE, validate each map, load it all into DuckDB.

    pipeline/out/recon.duckdb   the database every later step reads (schema: db.py, docs/database.md)

WHAT COUNTS AS ONE MATCH
    One match = one GRID series = one events file (`events_{seriesId}_grid.jsonl.zst`, required)
    plus, optionally, its ability supplement (`{seriesId}.jsonl.zst`). Inside a series:
    Series -> Map (GRID calls it a "game") -> Round -> Events.

WHAT COUNTS AS A VALID MAP
    A map is only used if ALL of these are true (see `validate_map`):
      - it was not rolled back by GRID (restarted maps leave an abandoned attempt in the feed)
      - both team IDs are known
      - the map name is known
      - every round has a winner and both teams' sides (attack/defense); one round that GRID started
        but never finished (a remade round) is dropped with a warning instead of losing the whole map
      - every player has an agent (5 per team)
      - there are kill events
      - there is a buy-phase snapshot (the full state GRID sends when the buy phase ends)
      - the map finished with a winner, the round wins add up to the final score, and the score is a
        real finished VALORANT score (13-x or an overtime win by 2; scores like 7-2 or 14-8 mean an unfinished map or a feed error)
    Anything else is skipped: it still goes into the database with games.valid = false and its reasons
    (games.skip_reasons, validation_log), but no analytics read it.

HOW ONE FILE IS READ (`read_series`)
    One pass over the feed drives two readers side by side:
      SeriesValidator (this file)    teams, rosters, sides and winners per round, the validation above, and
                                     the round clock of every ability cast (used by the Utility tab)
      feed.RoundScanner              every round's timeline and events with GRID's undos applied: kills,
                                     damage, casts, spike, end-of-buy loadouts
    plus the ability supplement (3D position + aim of each cast). The result is a set of table rows; nothing
    else ever reads the GRID files again. `read_series` only needs the files themselves: the app's "Upload match"
    button (api.py) calls `load_one()`, which runs exactly this reader + validation on the uploaded files and
    loads that one match the same way.

INCREMENTAL
    A series already in the database is skipped unless its files changed, `--force` is given or the schema
    version (db.py) changed. Each series is replaced as a whole (delete + insert in one transaction).

ALSO WRITES (git-ignored): pipeline/out/validation_report.json / .md, counts of valid / skipped maps and why.

Run (about 6 minutes for all 857 matches on 14 cores the first time, seconds after that; `make db` runs it):
    .venv/bin/python pipeline/ingest.py                    # everything in ../grid-data/val
    .venv/bin/python pipeline/ingest.py --series 2972877   # just one match (re-read it with --force)
    .venv/bin/python pipeline/ingest.py --file events_2972877_grid.jsonl.zst [--supplement 2972877.jsonl.zst]
                                                           # one match file from anywhere (what an upload does)
Stop the app (`make dev`) first: a writer needs the database file to itself.
"""
from __future__ import annotations

import argparse
import csv
import tempfile
import json
import os
import re
import shutil
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

import db
from common import DEFAULT_GRID, OUT, UPLOADS, read_zst_jsonl, read_zst_lines, to_seconds
from economy import NOT_GUNS, classify_rounds
from feed import WANTED as SCAN_WANTED, RoundScanner
from grid_events import standing

# The validator only looks at envelopes containing one of these event types (cheap substring check
# before JSON parsing; it also decides which envelopes update the series-level info below).
WANTED = (
    "grid-started-feed", "tournament-started-series", "series-started-game", "series-!started-game",
    "game-started-round", "round-ended-freezetime", "team-won-round", "game-ended-round",
    "player-killed-player", "team-won-game", "series-ended-game", "player-used-ability",
)
WANTED_QUOTED = tuple(f'"{t}"' for t in WANTED)
SCAN_QUOTED = tuple(f'"{t}"' for t in SCAN_WANTED)

# A map needs a buy-phase snapshot for at least this share of its rounds.
MIN_BUY_SNAPSHOT_SHARE = 0.8

STAGING = OUT / "staging"   # per-series JSON lines, bulk-loaded into DuckDB, then deleted


# ---------------------------------------------------------------- small helpers

def league_of(event: str) -> str:
    """'Game Changers NA - Split 2 2026' -> 'Game Changers NA'."""
    return event.split(" - ")[0].strip() if event else ""


def region_of(league: str) -> str:
    """Rough region for the team picker."""
    l = league.lower()
    if "masters" in l or "championship" in l:
        return "International"
    if any(k in l for k in ("americas", " na", " br", "latam")):
        return "Americas"
    if "emea" in l:
        return "EMEA"
    if any(k in l for k in ("jpn", "kr", "pacific", "sea", "oceania")):
        return "Pacific"
    return "Other"


def series_id_from_path(path: Path) -> str:
    """events_2972877_grid.jsonl.zst -> 2972877"""
    name = path.name
    return name.split("_")[1] if name.startswith("events_") else name.split(".")[0]


def us(t: float | None) -> int | None:
    """Unix seconds -> integer microseconds (how timestamps travel to DuckDB; exact for GRID's ms times)."""
    return None if t is None else round(t * 1_000_000)


def iso_us(text: str | None) -> int | None:
    return us(to_seconds(text)) if text else None


def rel(t: float, t0: float) -> float:
    """Seconds since the barriers dropped, to 0.1 s (the Match Viewer clock)."""
    return round(t - t0, 1)


def xyz(p: dict | None, prefix: str) -> dict:
    p = p or {}
    return {f"{prefix}x": p.get("x"), f"{prefix}y": p.get("y"), f"{prefix}z": p.get("z")}


# ---------------------------------------------------------------- the validator: one map, while reading

class MapState:
    """Everything the validator collects about one map (GRID 'game') while streaming the feed."""

    def __init__(self, game_id: str, session: int):
        self.game_id = game_id
        self.session = session
        self.number: int | None = None
        self.map_name: str | None = None
        self.started_at: str | None = None
        self.patch: str | None = None                       # game version, e.g. "12.07" (GRID titleVersion)
        self.teams: dict[str, str] = {}                     # team id -> name
        self.players: dict[str, dict[str, dict]] = {}        # team id -> player id -> {name, agent}
        self.rounds: dict[int, dict] = {}                    # round no -> {"sides": {team: side}, "winner", "win_type"}
        self.buy_snapshots: set[int] = set()                 # rounds with a full state at end of buy phase
        self.kills = 0
        self.winner: str | None = None
        self.final_score: dict[str, int] = {}
        self.current_round: int | None = None
        self.buy_end: float | None = None                   # time the current round's buy phase ended
        self.warnings: list[str] = []                       # non-fatal data issues, shown in the report

    def read_full_game(self, game: dict) -> None:
        """Pull map name, teams, sides and agents out of a full game state."""
        self.number = game.get("sequenceNumber", self.number)
        self.map_name = ((game.get("map") or {}).get("name")) or self.map_name
        self.started_at = game.get("startedAt") or self.started_at
        self.patch = (game.get("titleVersion") or {}).get("name") or self.patch
        for team in game.get("teams") or []:
            tid = team.get("id")
            if not tid:
                continue
            self.teams[tid] = team.get("name") or self.teams.get(tid, "")
            if "score" in team:
                self.final_score[tid] = team["score"]
            roster = self.players.setdefault(tid, {})
            for p in team.get("players") or []:
                agent = (p.get("character") or {}).get("name")
                if p.get("id") and (agent or p["id"] not in roster):
                    roster[p["id"]] = {"name": p.get("name", ""), "agent": agent or roster.get(p["id"], {}).get("agent")}


def find_game(series_state: dict | None, game_id: str | None = None) -> dict | None:
    """The game a (possibly partial) series state is talking about: the given id, else the last one."""
    games = (series_state or {}).get("games") or []
    if not games:
        return None
    if game_id:
        return next((g for g in games if g.get("id") == game_id), None)
    return games[-1]


class SeriesValidator:
    """Reads one series (call on_event for every event of a WANTED envelope), then `finish()` validates."""

    def __init__(self, series_id: str, has_supplement: bool):
        self.series = {"id": series_id, "tournament": "", "event": "", "league": "", "region": "",
                       "format": "", "started_at": None, "valid": None, "sessions": 0, "has_supplement": has_supplement}
        self.maps: dict[str, MapState] = {}       # game id -> collected state (all sessions)
        self.rolled_back: set[str] = set()
        self.session = 0
        # grid event id -> [game_id, round, side, team_id, player_id, in_buy_phase, secs_after_buy]
        self.casts: dict[str, list] = {}

    def game_of(self, ev: dict, gid: str | None = None) -> MapState | None:
        game = find_game(ev.get("seriesState"), gid)
        if not game or not game.get("id"):
            return None
        key = game["id"]
        if key not in self.maps:
            self.maps[key] = MapState(key, self.session)
        return self.maps[key]

    def on_event(self, ev: dict, t: float) -> None:
        series = self.series
        kind = ev["type"]
        state = ev.get("seriesState") or {}
        if ev.get("includesFullState") and state:
            # series-level info lives on every full state; keep the latest
            series["format"] = state.get("format") or series["format"]
            series["started_at"] = series["started_at"] or state.get("startedAt")
            if "valid" in state:
                series["valid"] = state["valid"]

        if kind == "grid-started-feed":
            self.session += 1
            series["sessions"] = self.session
        elif kind == "tournament-started-series":
            series["tournament"] = (ev["actor"].get("state") or {}).get("name", "")
        elif kind == "series-!started-game":
            self.rolled_back.add(ev["target"]["id"])
        elif kind == "series-started-game":
            m = self.game_of(ev, ev["target"].get("id") if ev["target"].get("type") == "game" else None)
            if m and ev.get("includesFullState"):
                m.read_full_game(find_game(state, m.game_id) or {})
        elif kind == "game-started-round":
            m = self.game_of(ev)
            if not m:
                return
            g = ev["actor"].get("state") or {}
            m.read_full_game(g)
            n = (ev["target"].get("state") or {}).get("sequenceNumber")
            if n is None:
                return
            m.current_round, m.buy_end = n, None
            sides = {tm["id"]: tm["side"] for tm in g.get("teams") or [] if tm.get("side")}
            m.rounds[n] = {"sides": sides, "winner": None, "win_type": None}  # a replayed round overwrites
        elif kind == "round-ended-freezetime":
            m = self.game_of(ev)
            if m and m.current_round is not None:
                m.buy_end = t
                if ev.get("includesFullState"):
                    m.buy_snapshots.add(m.current_round)
        elif kind == "team-won-round":
            m = self.game_of(ev)
            n = (ev["target"].get("state") or {}).get("sequenceNumber")
            if not m or n is None:
                return
            rnd = m.rounds.setdefault(n, {"sides": {}, "winner": None, "win_type": None})
            rnd["winner"] = ev["actor"]["id"]
            rnd["win_type"] = ((ev["actor"].get("state") or {}).get("round") or {}).get("winType")
            side = (ev["actor"].get("state") or {}).get("side")
            if side and ev["actor"]["id"] not in rnd["sides"]:
                rnd["sides"][ev["actor"]["id"]] = side
        elif kind == "game-ended-round":
            m = self.game_of(ev)
            if m:
                m.read_full_game(ev["actor"].get("state") or {})
        elif kind == "player-killed-player":
            m = self.game_of(ev)
            if m:
                m.kills += 1
        elif kind == "team-won-game":
            m = self.game_of(ev, ev["target"].get("id"))
            if m:
                m.winner = ev["actor"]["id"]
        elif kind == "series-ended-game":
            m = self.game_of(ev, (ev["actor"].get("stateDelta") or {}).get("games", [{}])[0].get("id"))
            if m and ev.get("includesFullState"):
                m.read_full_game(find_game(state, m.game_id) or {})
        elif kind == "player-used-ability":
            m = self.game_of(ev)
            actor = ev["actor"].get("state") or {}
            if not m or m.current_round is None or not actor.get("teamId"):
                return
            in_buy = m.buy_end is None or t < m.buy_end
            self.casts[ev["id"]] = [m.game_id, m.current_round, actor.get("side"), actor["teamId"],
                                    ev["actor"]["id"], int(in_buy),
                                    None if m.buy_end is None else round(t - m.buy_end, 1)]

    def finish(self) -> list[tuple[MapState, list[str]]]:
        """Fill in missing sides, derive event / league / region, validate. Returns [(map, skip reasons)]
        in series order (feed session, then game number)."""
        # fill in the sides of rounds where only the winner's side was known
        for m in self.maps.values():
            for rnd in m.rounds.values():
                if len(rnd["sides"]) == 1 and len(m.teams) == 2:
                    (tid, side), = rnd["sides"].items()
                    other = next(x for x in m.teams if x != tid)
                    rnd["sides"][other] = "defender" if side == "attacker" else "attacker"
        s = self.series
        s["event"] = s["tournament"].split(" (")[0]
        s["league"] = league_of(s["event"])
        s["region"] = region_of(s["league"])
        return [(m, validate_map(m, self.rolled_back))
                for m in sorted(self.maps.values(), key=lambda x: (x.session, x.number or 0))]


# ---------------------------------------------------------------- validation

def validate_map(m: MapState, rolled_back: set[str]) -> list[str]:
    """Return the reasons a map is NOT usable (empty list = valid). See module docstring."""
    reasons: list[str] = []
    if m.game_id in rolled_back:
        return ["rolled back by GRID (restarted map)"]
    if len(m.teams) != 2:
        reasons.append("missing team IDs")
    if not m.map_name:
        reasons.append("missing map name")
    if not m.rounds:
        reasons.append("no rounds")
    else:
        numbers = sorted(m.rounds)
        if numbers != list(range(1, len(numbers) + 1)):
            reasons.append("gaps in round numbers")
        # GRID sometimes starts a round that never gets a result (a remade round after a technical
        # issue). One such round is dropped with a warning; more than one means the feed is unreliable.
        no_winner = [n for n, r in m.rounds.items() if r.get("winner") is None]
        if len(no_winner) == 1 and len(m.rounds) > 1:
            del m.rounds[no_winner[0]]
            m.warnings.append(f"round {no_winner[0]} had no result and was dropped")
        elif no_winner:
            reasons.append("round without a winner")
        if any(len(r.get("sides", {})) != 2 for r in m.rounds.values()):
            reasons.append("round without both teams' sides")
    # bench players GRID lists as "inactive" have no agent; we need 5 players WITH an agent per team
    if len(m.players) != 2 or any(sum(1 for x in p.values() if x["agent"]) < 5 for p in m.players.values()):
        reasons.append("missing players or agents")
    if m.kills == 0:
        reasons.append("no kill events")
    if not m.rounds or len(m.buy_snapshots & set(m.rounds)) < MIN_BUY_SNAPSHOT_SHARE * len(m.rounds):
        reasons.append("no buy-phase snapshot")
    if m.winner is None:
        reasons.append("map did not finish with a winner")
    elif m.rounds and not reasons:
        wins = Counter(r["winner"] for r in m.rounds.values())
        if wins.most_common(1)[0][0] != m.winner or any(
                m.final_score.get(t) is not None and m.final_score[t] != wins.get(t, 0) for t in m.teams):
            reasons.append("round wins don't match the final score")
        elif not is_finished_score(sorted(wins.values(), reverse=True) + [0]):
            reasons.append("not a real final score (e.g. 7-2 or 14-8: unfinished map or feed error)")
    return reasons


def is_finished_score(scores: list[int]) -> bool:
    """A real VALORANT map ends 13-x (x <= 11), or in overtime with a 2-round lead (14-12, 15-13...)."""
    win, lose = scores[0], scores[1]
    return (win == 13 and lose <= 11) or (lose >= 12 and win - lose == 2)


# ---------------------------------------------------------------- one match -> table rows

def read_series(events_path: Path, supplement_path: Path | None = None,
                series_id: str | None = None) -> dict[str, list[dict]]:
    """Read one match (events file + optional ability supplement): {table name: [row dicts]}.
    The series id comes from the file name (events_{id}_grid.jsonl.zst) unless given.

    Timestamps are integer microseconds here (ingest turns them into TIMESTAMPs while loading)."""
    events_path = Path(events_path)
    sid = series_id or series_id_from_path(events_path)
    has_sup = bool(supplement_path and Path(supplement_path).exists())
    validator, scanner = SeriesValidator(sid, has_sup), RoundScanner()

    # ---- one pass over the feed, both readers side by side
    for line in read_zst_lines(events_path):
        for_validator = any(k in line for k in WANTED_QUOTED)
        if not (for_validator or "-!" in line or any(k in line for k in SCAN_QUOTED)):
            continue
        env = json.loads(line)
        t = to_seconds(env["occurredAt"])
        for ev in env["events"]:
            if for_validator:
                validator.on_event(ev, t)
            scanner.on_event(ev, t)
    checked = validator.finish()
    s = validator.series
    out: dict[str, list[dict]] = {name: [] for name, *_ in db.TABLES}

    out["series"].append({
        "series_id": sid, "tournament": s["tournament"], "event": s["event"], "league": s["league"],
        "region": s["region"], "format": s["format"], "started_at": iso_us(s["started_at"]),
        "grid_valid": s["valid"], "sessions": s["sessions"], "has_supplement": has_sup,
        "events_file": events_path.name, "source_mtime": source_mtime(events_path, supplement_path),
        "loaded_at": us(time.time()),
    })

    # ---- maps, teams, rosters (validator)
    active: dict[str, dict[str, str]] = {}     # game id -> player id -> team id (players with an agent)
    counted: dict[str, set[int]] = {}          # game id -> rounds the analytics use
    for order, (m, reasons) in enumerate(checked, 1):
        gid = m.game_id
        valid = not reasons
        counted[gid] = set(m.rounds) if valid else set()
        out["games"].append({
            "game_id": gid, "series_id": sid, "game_number": m.number, "series_order": order,
            "session": m.session, "map": m.map_name, "patch": m.patch or None,
            "patch_source": "feed" if m.patch else None,
            "started_at": iso_us(m.started_at or s["started_at"]), "winner_team_id": m.winner,
            "rounds_played": len(m.rounds), "kill_events": m.kills, "rolled_back": gid in validator.rolled_back,
            "valid": valid, "skip_reasons": reasons, "warnings": m.warnings,
        })
        for no, (tid, name) in enumerate(m.teams.items(), 1):
            out["game_teams"].append({"game_id": gid, "team_id": tid, "team_no": no, "team_name": name,
                                      "final_score": m.final_score.get(tid)})
        for tid, roster in m.players.items():
            for no, (pid, p) in enumerate(roster.items(), 1):
                out["game_players"].append({"game_id": gid, "player_id": pid, "team_id": tid, "player_no": no,
                                            "player_name": p["name"], "agent": p["agent"]})
                if p["agent"]:
                    active.setdefault(gid, {})[pid] = tid
        for r in reasons:
            out["validation_log"].append({"series_id": sid, "game_id": gid, "map": m.map_name,
                                          "level": "skipped", "message": r})
        for w in m.warnings:
            out["validation_log"].append({"series_id": sid, "game_id": gid, "map": m.map_name,
                                          "level": "warning", "message": w})
    known_games = {m.game_id for m, _ in checked}

    # ---- rounds and their events (scanner), every game GRID played rounds in
    feed_casts: dict[str, dict] = {}           # cast id -> ability_casts row (completed below)
    for gid, game_rounds in scanner.rounds.items():
        if not game_rounds:
            continue
        if gid not in known_games:             # never happens with GRID's files; keeps every round's game listed
            out["games"].append({"game_id": gid, "series_id": sid, "valid": False, "rolled_back": gid in scanner.rolled_back,
                                 "skip_reasons": ["not seen by the validator"], "warnings": []})
        missing = counted.get(gid, set()) - set(game_rounds)
        if missing:
            raise ValueError(f"game {gid}: counted rounds {sorted(missing)} not in the round scan")
        economy = classify_rounds({n: R["buys"] for n, R in game_rounds.items() if R.get("buys")},
                                  {n: R["winner"] for n, R in game_rounds.items()})
        for n in sorted(game_rounds):
            round_rows(out, feed_casts, sid, gid, game_rounds[n], n in counted.get(gid, ()),
                       economy.get(n, {}), active.get(gid, {}))

    cast_rows(out, feed_casts, sid, validator.casts, supplement_path if has_sup else None)
    return out


def round_rows(out: dict[str, list], feed_casts: dict[str, dict], sid: str, gid: str, R: dict, counted: bool,
               economy: dict[str, dict], team_of: dict[str, str]) -> None:
    """Rows for one scanned round: rounds, team_rounds, kills, damage_events, spike_events, player_rounds,
    and the feed half of its ability casts. team_of = rostered player (has an agent) -> team id."""
    n = R["n"]
    t0 = R["buy_end"] or R["start"]                      # 0:00 = barriers drop
    t_end = R["end"] or R["won_at"] or t0
    key = {"game_id": gid, "round_number": n}
    out["rounds"].append({
        **key, "counted": counted, "started_at": us(R["start"]),
        "buy_ended_at": us(R["buy_end"]), "ended_at": us(R["end"]), "won_at": us(R["won_at"]),
        "winner_team_id": R["winner"], "win_type": R["win_type"],
        "buy_phase_s": round(t0 - R["start"], 1), "length_s": round(((R["won_at"] or t_end) - t0), 1),
    })

    # teams: the round's sides first (GRID's order), then any other team the economy knows
    buys = R.get("buys") or {}
    side_no = {tid: no for no, tid in enumerate(R["sides"], 1)}
    for tid in dict.fromkeys([*R["sides"], *economy]):
        b = buys.get(tid)
        e = economy.get(tid) or {}
        out["team_rounds"].append({
            **key, "team_id": tid, "side_no": side_no.get(tid), "side": R["sides"].get(tid),
            "won": None if R["winner"] is None else R["winner"] == tid,
            "loadout_total": b[0] if b else None, "money_total": b[1] if b else None,
            "players_counted": b[2] if b else None, "players_priced": b[3] if b else None,
            "avg_loadout": e.get("avg"), "round_type": e.get("type"), "bonus": e.get("bonus"),
        })

    # kills, in feed order; the weapon falls back to the killer's last damage source on the victim
    box: dict[str, Counter] = defaultdict(Counter)       # player -> kills / deaths / assists / damage
    kills = []
    for no, k in enumerate(R["kills"], 1):
        w, from_dmg = k["w"], False
        if not w:
            prev = [d for d in R["damage"] if d["a"] == k["k"] and d["v"] == k["v"] and d["t"] <= k["t"] + 0.05]
            w, from_dmg = (prev[-1]["src"] if prev else None), bool(prev)
        kt, vt = team_of.get(k["k"]), team_of.get(k["v"])
        kills.append({
            **key, "kill_no": no, "occurred_at": us(k["t"]), "round_time_s": rel(k["t"], t0),
            "killer_id": k["k"], "victim_id": k["v"], "killer_team_id": kt, "victim_team_id": vt,
            "weapon": w, "weapon_from_damage": from_dmg, "assister_ids": k["as"],
            "team_kill": None if kt is None or vt is None else kt == vt, "first_blood": False,
            **xyz(k["kpos"], "killer_"), **xyz(k["vpos"], "victim_"),
        })
    # first blood = first enemy kill of the round (by time) between two rostered players
    enemy = [k for _, k in sorted(zip(R["kills"], kills), key=lambda x: x[0]["t"]) if k["team_kill"] is False]
    if enemy:
        enemy[0]["first_blood"] = True
    for k in enemy:
        box[k["killer_id"]]["kills"] += 1
        box[k["victim_id"]]["deaths"] += 1
        for a in set(k["assister_ids"]):
            if team_of.get(a) == k["killer_team_id"]:
                box[a]["assists"] += 1
    out["kills"] += kills

    for no, d in enumerate(R["damage"], 1):
        out["damage_events"].append({
            **key, "damage_no": no, "occurred_at": us(d["t"]), "round_time_s": rel(d["t"], t0),
            "attacker_id": d["a"], "victim_id": d["v"], "source": d["src"], "amount": d["amt"],
            **xyz(d["apos"], "attacker_"), **xyz(d["vpos"], "victim_"),
        })
        at, vt = team_of.get(d["a"]), team_of.get(d["v"])
        if at and vt and at != vt:
            box[d["a"]]["damage"] += d["amt"]

    for no, sp in enumerate(R["spike"], 1):
        out["spike_events"].append({
            **key, "spike_no": no, "occurred_at": us(sp["t"]), "round_time_s": rel(sp["t"], t0),
            "event": sp["type"], "player_id": sp["p"], "team_id": sp["team"], **xyz(sp["pos"], ""),
        })

    for no, c in enumerate(R["casts"], 1):
        feed_casts[c["eid"]] = {
            "cast_id": c["eid"], "game_id": gid, "series_id": sid, "round_number": n, "cast_no": no,
            "player_id": c["p"], "ability": c["ab"], "occurred_at": us(c["t"]),
            "round_time_s": rel(c["t"], t0), "in_feed": True, "undone": False, "in_supplement": False,
            **xyz(c["pos"], "feed_"),
        }

    # every rostered player + everyone in the end-of-buy snapshot
    snap = R.get("snapshot") or {}
    for pid in dict.fromkeys([*team_of, *snap]):
        p = snap.get(pid) or {}
        items = p.get("items")
        out["player_rounds"].append({
            **key, "player_id": pid, "team_id": team_of.get(pid) or p.get("team"),
            "loadout_value": p.get("loadout"), "money": p.get("money"), "inventory": items,
            "guns": sorted({i for i in items if i not in NOT_GUNS}) if items is not None else None,
            **{k: box[pid][k] for k in ("kills", "deaths", "assists", "damage")},
        })


def cast_rows(out: dict[str, list], feed_casts: dict[str, dict], sid: str, clock: dict[str, list],
              supplement: Path | None) -> None:
    """ability_casts rows: the feed casts (from round_rows) + the validator's round clock + the ability
    supplement (3D standing position and aim), joined on the GRID event id.

    clock = SeriesValidator.casts: event id -> [game, round, side, team, player, in buy phase, secs after buy]"""
    for eid, (gid, n, side, tid, pid, in_buy, secs) in clock.items():
        row = feed_casts.get(eid)
        if row is None:                         # GRID took this cast back (player-!used-ability)
            row = feed_casts[eid] = {"cast_id": eid, "game_id": gid, "series_id": sid, "round_number": n,
                                     "player_id": pid, "in_feed": False, "undone": True, "in_supplement": False}
        row.update({"team_id": tid, "side": side, "in_buy_phase": bool(in_buy), "secs_after_buy": secs})
    if supplement:
        sup = list(read_zst_jsonl(Path(supplement)))
        last_of = {c.get("grid_event_id"): i for i, c in enumerate(sup, 1)}
        for line_no, c in enumerate(sup, 1):
            eid = c.get("grid_event_id")
            row = feed_casts.get(eid) if eid else None
            # attach the row to its feed cast (same game and player; the last row wins if an event id repeats),
            # else it is a cast of its own
            if row is None or last_of[eid] != line_no or (row["game_id"], row["player_id"]) != (c.get("game_id"), c.get("player_id")):
                row = feed_casts[f"sup:{sid}:{line_no}"] = {
                    "cast_id": f"sup:{sid}:{line_no}", "game_id": c.get("game_id"), "series_id": sid,
                    "player_id": c.get("player_id"), "in_feed": False, "undone": False}
            pos, view = standing(c)
            row.update({
                "in_supplement": True, "sup_line": line_no, "sup_in_grid": bool(c.get("in_grid")),
                "sup_event_id": eid, "ability": c.get("ability"), "slot": c.get("slot"),
                "charges": c.get("charges_consumed"), "quality": c.get("quality"),
                "sup_occurred_at": iso_us(c.get("occurred_at")), **xyz(pos, ""), **xyz(view, "view_"),
            })
    for row in feed_casts.values():
        row.setdefault("occurred_at", row.get("sup_occurred_at"))
        out["ability_casts"].append(row)


def source_mtime(events: Path, supplement: Path | None) -> float:
    """Newest modification time of a series' files (a change means: load it again)."""
    return max(p.stat().st_mtime for p in (events, supplement) if p and Path(p).exists())


# ---------------------------------------------------------------- loading into DuckDB

def _work(args: tuple[str, str | None, str]) -> tuple[str, str | None]:
    """Process-pool worker: read one series and write its rows as JSON lines into the staging folder."""
    events, supplement, staging = args
    sid = series_id_from_path(Path(events))
    try:
        tables = read_series(Path(events), Path(supplement) if supplement else None)
    except Exception as exc:  # a broken file must not stop the other 856
        return sid, f"{type(exc).__name__}: {exc}"
    for name, rows in tables.items():
        if rows:
            with open(Path(staging) / f"{name}.{sid}.jsonl", "w") as fh:
                fh.writelines(json.dumps(r, separators=(",", ":")) + "\n" for r in rows)
    return sid, None


def insert_files(con, table: str, files: list[Path], batch: int = 100) -> None:
    """Insert JSON-lines files of row dicts into a table. DuckDB parses each batch of files in parallel
    (much faster than row-by-row inserts from Python); batches keep the memory use low."""
    cols = con.execute(f"SELECT column_name, data_type FROM information_schema.columns "
                       f"WHERE table_name = '{table}' ORDER BY ordinal_position").fetchall()
    # timestamps travel as integer microseconds
    spec = {c: ("BIGINT" if t == "TIMESTAMP" else t) for c, t in cols}
    select = ", ".join(f"make_timestamp({c})" if t == "TIMESTAMP" else c for c, t in cols)
    for i in range(0, len(files), batch):
        con.execute(f"INSERT INTO {table} SELECT {select} FROM read_json(?, format = 'newline_delimited', "
                    f"columns = {spec!r})", [[str(f) for f in files[i:i + batch]]])


def insert_rows(con, table: str, rows: list[dict]) -> None:
    """Insert row dicts through a temporary JSON-lines file (see insert_files)."""
    if not rows:
        return
    STAGING.mkdir(parents=True, exist_ok=True)
    path = STAGING / f"{table}.rows.jsonl"
    with open(path, "w") as fh:
        fh.writelines(json.dumps(r, separators=(",", ":")) + "\n" for r in rows)
    insert_files(con, table, [path])
    path.unlink()


def find_match_files(folder: Path, supplements: Path | None) -> list[tuple[Path, Path | None]]:
    """Every events file in `folder`, paired with its ability supplement if there is one."""
    pairs = []
    for events in sorted(folder.glob("events_*_grid.jsonl.zst")):
        sup = supplements / f"{series_id_from_path(events)}.jsonl.zst" if supplements else None
        pairs.append((events, sup if sup and sup.exists() else None))
    return pairs


def find_uploaded_files() -> list[tuple[Path, Path | None]]:
    """Matches a coach uploaded in the app (pipeline/out/uploads/{series id}/), so a rebuilt database keeps them."""
    pairs = []
    for folder in sorted(p for p in UPLOADS.glob("*") if p.is_dir()):
        events = sorted(folder.glob("events_*_grid.jsonl*"))
        sups = sorted(folder.glob(f"{folder.name}.jsonl*"))
        if events:
            pairs.append((events[0], sups[0] if sups else None))
    return pairs


def load_meta(con, grid: Path) -> None:
    """GRID's own metadata CSVs (schedule, game list, rosters), VALORANT rows only, with their line numbers.
    Small (a few thousand rows), so they are simply reloaded on every run."""
    def num(text: str) -> int | None:
        return int(text) if text.strip().lstrip("-").isdigit() else None

    def csv_rows(path: Path) -> list[dict]:
        if not path.exists():
            return []
        with open(path, newline="", encoding="utf-8") as fh:
            return list(csv.DictReader(fh))

    con.execute("DELETE FROM meta_series; DELETE FROM meta_games; DELETE FROM meta_rosters")
    insert_rows(con, "meta_series", [
        {"series_id": r["series_id"], "event": r["event"], "stage": r["stage"],
         "scheduled_start": iso_us(r["scheduled_start"]), "teams": r["teams"]}
        for r in csv_rows(grid / "val" / "series.csv")])
    insert_rows(con, "meta_games", [
        {**{k: r[k] for k in ("game_id", "series_id", "map", "patch", "winner_team_id", "team1_id", "team1_name",
                              "team1_side", "team2_id", "team2_name", "team2_side")},
         "row_no": i, "game_number": num(r["game_number"]), "started_at": iso_us(r["started_at"]),
         "finished": r["finished"] == "True", "team1_score": num(r["team1_score"]), "team2_score": num(r["team2_score"])}
        for i, r in enumerate(csv_rows(grid / "meta" / "games.csv"), 1) if r["title"] == "val"])
    insert_rows(con, "meta_rosters", [
        {"row_no": i, "game_id": r["game_id"], "team_id": r["team_id"], "player_id": r["player_id"],
         "player_name": r["player_name"], "agent": r["character_id"], "participation": r["participation_status"]}
        for i, r in enumerate(csv_rows(grid / "meta" / "rosters.csv"), 1) if r["title"] == "val"])


def refresh_derived(con) -> None:
    """Things that depend on more than one series: patch fallback, latest team / player names."""
    # patch: GRID's titleVersion from the feed; if the feed had none, meta/games.csv
    con.execute("""UPDATE games SET patch = mg.patch, patch_source = 'games_csv'
                   FROM meta_games mg WHERE games.game_id = mg.game_id AND games.patch IS NULL
                     AND coalesce(mg.patch, '') <> ''""")
    con.execute("UPDATE games SET patch_major = TRY_CAST(trim(split_part(patch, '.', 1)) AS INTEGER)")
    con.execute("DELETE FROM teams; DELETE FROM players")
    con.execute("""INSERT INTO teams SELECT team_id, arg_max(team_name, (g.started_at, g.game_id))
                   FROM game_teams JOIN games g USING (game_id) GROUP BY team_id""")
    con.execute("""INSERT INTO players SELECT player_id, arg_max(player_name, (g.started_at, g.game_id))
                   FROM game_players JOIN games g USING (game_id) GROUP BY player_id""")


def load(grid: Path, folder: Path, supplements: Path | None, only: set[str] | None = None,
         workers: int | None = None, force: bool = False) -> None:
    t_start = time.time()
    con = db.connect(read_only=False)
    version = db.schema_version(con)
    if version != db.SCHEMA_VERSION:
        if version is None:
            print(f"new database: building {db.DB_PATH.name}")
        else:
            print(f"schema version changed -> rebuilding {db.DB_PATH.name} from scratch")
        db.drop_all(con)
        force = True
    db.create_schema(con)

    pairs = find_match_files(folder, supplements)
    in_grid = {series_id_from_path(e) for e, _ in pairs}
    pairs += [p for p in find_uploaded_files() if series_id_from_path(p[0]) not in in_grid]
    if only:
        pairs = [p for p in pairs if series_id_from_path(p[0]) in only]
    loaded = dict(con.execute("SELECT series_id, source_mtime FROM series").fetchall())
    todo = [(e, s) for e, s in pairs
            if force or loaded.get(series_id_from_path(e)) != source_mtime(e, s)]
    print(f"{len(pairs)} match files, {len(pairs) - len(todo)} already in the database, {len(todo)} to read")

    shutil.rmtree(STAGING, ignore_errors=True)
    STAGING.mkdir(parents=True)
    errors: dict[str, str] = {}
    t0 = time.time()
    jobs = [(str(e), str(s) if s else None, str(STAGING)) for e, s in todo]
    with ProcessPoolExecutor(max_workers=workers or max(1, (os.cpu_count() or 2) - 2)) as pool:
        for i, (sid, err) in enumerate(pool.map(_work, jobs, chunksize=1), 1):
            if err:
                errors[sid] = err
            if i % 50 == 0 or i == len(jobs):
                print(f"  {i}/{len(jobs)} read ({time.time() - t0:.0f} s)")

    t1 = time.time()
    con.execute("BEGIN TRANSACTION")
    delete_series(con, [series_id_from_path(e) for e, _ in todo])
    for name, *_ in db.TABLES:                 # every series' rows, table by table
        files = sorted(STAGING.glob(f"{name}.*.jsonl"))
        if files:
            insert_files(con, name, files)
    for sid, err in errors.items():
        con.execute("INSERT INTO validation_log VALUES (?, NULL, NULL, 'error', ?)", [sid, err])
    load_meta(con, grid)
    refresh_derived(con)
    con.execute("INSERT OR REPLACE INTO db_info VALUES ('schema_version', ?), ('loaded_at', ?), ('grid_folder', ?)",
                [str(db.SCHEMA_VERSION), datetime.now().isoformat(timespec="seconds"), str(grid)])
    con.execute("COMMIT")
    shutil.rmtree(STAGING, ignore_errors=True)
    if todo:
        con.execute("CHECKPOINT")
    print(f"loaded into {db.DB_PATH} in {time.time() - t1:.0f} s")
    write_report(con)
    con.close()
    print(f"ingest done in {time.time() - t_start:.0f} s")


def delete_series(con, series_ids: list[str]) -> None:
    """Remove every row of these series (call inside a transaction; they are about to be (re)loaded)."""
    if not series_ids:
        return
    con.execute("CREATE OR REPLACE TEMP TABLE replaced AS SELECT unnest(?::VARCHAR[]) AS series_id", [series_ids])
    for name in db.SERIES_TABLES:
        if name in ("games", "validation_log", "ability_casts"):
            con.execute(f"DELETE FROM {name} WHERE series_id IN (SELECT series_id FROM replaced)")
        else:   # child tables: by game
            con.execute(f"DELETE FROM {name} WHERE game_id IN (SELECT game_id FROM games "
                        f"WHERE series_id IN (SELECT series_id FROM replaced))")
    con.execute("DELETE FROM series WHERE series_id IN (SELECT series_id FROM replaced)")
    con.execute("DROP TABLE replaced")


# ---------------------------------------------------------------- one match at a time (the app's "Upload match")

class UploadError(ValueError):
    """A match file that can't be loaded; the message is shown to the coach as is."""


SERIES_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")   # GRID's ids are digits; this also names the upload folder


def check_series_id(sid) -> str:
    """The series id as a safe folder / file name, or UploadError (an id like ../.. would escape uploads/)."""
    sid = str(sid)
    if not SERIES_ID.fullmatch(sid):
        raise UploadError("This file's seriesId isn't a valid GRID match id (only letters, digits, - and _, up to "
                          "40 characters). Pick the events_<series id>_grid.jsonl.zst file exactly as GRID gave it.")
    return sid


def sniff_events(path: Path) -> str:
    """Check that a file looks like a GRID events feed and return its series id (from the feed itself, so the
    file can have any name). Raises UploadError with a plain-English reason."""
    try:
        for line in read_zst_lines(path):
            if not line.strip():
                continue
            env = json.loads(line)
            if not isinstance(env, dict) or not isinstance(env.get("events"), list) or not env.get("seriesId"):
                raise UploadError("This isn't a GRID events file: its first line has no seriesId / events. "
                                  "Pick the file called events_<series id>_grid.jsonl.zst.")
            return check_series_id(env["seriesId"])
    except UploadError:
        raise
    except Exception as exc:   # not zstd / not text / not JSON
        why = "its lines aren't JSON" if isinstance(exc, json.JSONDecodeError) else "it isn't a .zst or text file"
        raise UploadError(f"Couldn't read this file as GRID match data ({why}). Pick the "
                          f"events_<series id>_grid.jsonl.zst file (or the same file unzipped, .jsonl).") from exc
    raise UploadError("The events file is empty.")


def sniff_supplement(path: Path, series_id: str) -> None:
    """Check that a file looks like the ability supplement of this series."""
    try:
        for line in read_zst_lines(path):
            if not line.strip():
                continue
            row = json.loads(line)
            if not isinstance(row, dict) or "grid_event_id" not in row or "game_id" not in row:
                raise UploadError("The second file isn't an ability supplement (expected rows with grid_event_id "
                                  "and game_id). Pick <series id>.jsonl.zst, or leave it empty.")
            if str(row.get("series_id") or series_id) != series_id:
                raise UploadError(f"The ability supplement is for match {row.get('series_id')}, but the events file "
                                  f"is match {series_id}.")
            return
    except UploadError:
        raise
    except Exception as exc:
        why = "its lines aren't JSON" if isinstance(exc, json.JSONDecodeError) else "it isn't a .zst or text file"
        raise UploadError(f"Couldn't read the ability supplement ({why}).") from exc
    raise UploadError("The ability supplement is empty.")


def load_one(con, events: Path, supplement: Path | None = None, series_id: str | None = None) -> dict:
    """Validate one match (events file + optional ability supplement) and load it into the open read-write
    connection, replacing that series if it is already there. Same reader, validation and tables as a full
    ingest. Returns a report: series, teams (new ones flagged), maps loaded / skipped with reasons, patches.

    New team = a team with a usable map in this match that had no usable map in the database before."""
    events = Path(events)
    sid = check_series_id(series_id) if series_id else sniff_events(events)
    if supplement:
        sniff_supplement(Path(supplement), sid)
    tables = read_series(events, supplement, series_id=sid)
    if not tables["games"]:
        raise UploadError("No maps found in this file: GRID never started a map in it (an empty or cancelled match?).")
    db.create_schema(con)
    known = {r[0] for r in con.execute(   # teams already in the app (a replaced match's teams aren't new)
        "SELECT DISTINCT gt.team_id FROM game_teams gt JOIN games g USING (game_id) WHERE g.valid").fetchall()}
    replaced = con.execute("SELECT count(*) FROM series WHERE series_id = ?", [sid]).fetchone()[0] > 0
    with tempfile.TemporaryDirectory(prefix="recon-upload-", dir=OUT) as tmp:
        con.execute("BEGIN TRANSACTION")
        try:
            delete_series(con, [sid])
            for name, *_ in db.TABLES:
                rows = tables.get(name) or []
                if rows:
                    path = Path(tmp) / f"{name}.jsonl"
                    with open(path, "w") as fh:
                        fh.writelines(json.dumps(r, separators=(",", ":")) + "\n" for r in rows)
                    insert_files(con, name, [path])
            refresh_derived(con)
            con.execute("INSERT OR REPLACE INTO db_info VALUES ('loaded_at', ?)", [datetime.now().isoformat(timespec="seconds")])
            con.execute("COMMIT")
        except Exception:
            con.execute("ROLLBACK")
            raise
    con.execute("CHECKPOINT")
    write_report(con, quiet=True)

    s = tables["series"][0]
    games = db.rows(con, """
        SELECT g.game_id, g.series_order, g.game_number, g.map, g.patch, g.valid, g.skip_reasons, g.warnings, g.rounds_played,
               g.winner_team_id, list(gt.team_id ORDER BY gt.team_no) AS team_ids,
               list(gt.final_score ORDER BY gt.team_no) AS scores
        FROM games g LEFT JOIN game_teams gt USING (game_id)
        WHERE g.series_id = ? GROUP BY ALL ORDER BY g.series_order""", [sid])
    names = dict(con.execute("SELECT gt.team_id, any_value(gt.team_name) FROM game_teams gt JOIN games g USING (game_id) "
                             "WHERE g.series_id = ? GROUP BY 1", [sid]).fetchall())
    usable = {t for g in games if g["valid"] for t in g["team_ids"] if t}
    teams = [{"id": tid, "name": names.get(tid) or tid, "new": tid in usable and tid not in known,
              "usable": tid in usable} for tid in names]
    return {
        "series_id": sid, "replaced": replaced, "event": s["event"], "tournament": s["tournament"],
        "has_supplement": s["has_supplement"], "teams": teams,
        "maps": [{"game": g["game_number"], "map": g["map"], "patch": g["patch"], "valid": g["valid"],
                  "reasons": list(g["skip_reasons"] or []), "warnings": list(g["warnings"] or []),
                  "rounds": g["rounds_played"] if g["valid"] else 0,
                  "score": [x for x in g["scores"] if x is not None], "team_ids": [t for t in g["team_ids"] if t]}
                 for g in games],
        "maps_loaded": sum(1 for g in games if g["valid"]),
        "maps_skipped": sum(1 for g in games if not g["valid"]),
        "rounds": sum(g["rounds_played"] or 0 for g in games if g["valid"]),
        "patches": sorted({g["patch"] for g in games if g["valid"] and g["patch"]}),
    }


# ---------------------------------------------------------------- validation report

def write_report(con, quiet: bool = False) -> dict:
    """pipeline/out/validation_report.json / .md from the database (git-ignored)."""
    q = lambda sql: con.execute(sql).fetchall()   # noqa: E731
    skipped = [{"series_id": s, "game_id": g, "map": m, "reasons": list(r)} for s, g, m, r in
               q("SELECT series_id, game_id, map, skip_reasons FROM games WHERE NOT valid ORDER BY series_id, series_order")]
    reasons = Counter(r for s in skipped for r in s["reasons"])
    by_main_reason = Counter(s["reasons"][0] for s in skipped)
    errors = dict(q("SELECT series_id, message FROM validation_log WHERE level = 'error' ORDER BY series_id"))
    (n_series, n_valid, n_grid_invalid, n_sup) = q("""
        SELECT (SELECT count(*) FROM series), count(*) FILTER (WHERE g.valid),
               count(*) FILTER (WHERE g.valid AND s.grid_valid = false), count(*) FILTER (WHERE g.valid AND s.has_supplement)
        FROM games g JOIN series s USING (series_id)""")[0]
    no_valid = [r[0] for r in q("SELECT series_id FROM series WHERE series_id NOT IN "
                                "(SELECT series_id FROM games WHERE valid) ORDER BY series_id")]
    report = {
        "generated": datetime.now().isoformat(timespec="seconds"),
        "match_definition": "one match = one GRID series = events file (required) + ability supplement (optional)",
        "database": str(db.DB_PATH),
        "series_read": n_series,
        "series_failed_to_read": errors,
        "series_with_no_valid_maps": no_valid,
        "series_marked_invalid_by_grid": [r[0] for r in q("SELECT series_id FROM series WHERE grid_valid = false ORDER BY 1")],
        "maps_valid": n_valid,
        "maps_valid_from_grid_invalid_series": n_grid_invalid,
        "maps_valid_with_ability_supplement": n_sup,
        "patch_sources": {k or "unknown": n for k, n in q("SELECT patch_source, count(*) FROM games WHERE valid GROUP BY 1 ORDER BY 1")},
        "maps_by_big_patch": {str(k) if k is not None else "?": n for k, n in
                              q("SELECT patch_major, count(*) FROM games WHERE valid GROUP BY 1 ORDER BY 1")},
        "maps_valid_with_warnings": [{"series_id": s, "map": m, "warnings": list(w)} for s, m, w in
                                     q("SELECT series_id, map, warnings FROM games WHERE valid AND len(warnings) > 0 "
                                       "ORDER BY series_id, series_order")],
        "maps_skipped": len(skipped),
        "skipped_by_first_reason": dict(by_main_reason.most_common()),
        "skip_reasons_all": dict(reasons.most_common()),
        "skipped_maps": skipped,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "validation_report.json").write_text(json.dumps(report, indent=1))
    md = [
        "# Recon ingest: validation report", "",
        f"Generated {report['generated']}. {report['match_definition']}.", "",
        f"- Matches (series) read: **{report['series_read']}** (failed to read: {len(errors)})",
        f"- Valid maps: **{report['maps_valid']}** ({report['maps_valid_with_ability_supplement']} with ability data)",
        f"- Patch: {report['patch_sources']}; valid maps per big patch: {report['maps_by_big_patch']}",
        f"- Skipped maps: **{report['maps_skipped']}**",
        f"- Valid maps kept with a warning (one unfinished round dropped): {len(report['maps_valid_with_warnings'])}",
        f"- Matches with no valid map at all: {len(no_valid)}",
        f"- Matches GRID marked invalid: {len(report['series_marked_invalid_by_grid'])} "
        f"(their maps are still checked one by one; {report['maps_valid_from_grid_invalid_series']} passed)", "",
        "## Why maps were skipped (main reason)", "",
        *[f"- {r}: {n}" for r, n in by_main_reason.most_common()], "",
        "## Skipped maps", "", "| series | map | game id | reasons |", "|---|---|---|---|",
        *[f"| {s['series_id']} | {s['map'] or '?'} | {s['game_id']} | {'; '.join(s['reasons'])} |" for s in skipped],
    ]
    (OUT / "validation_report.md").write_text("\n".join(md) + "\n")
    if not quiet:
        print(f"valid maps: {report['maps_valid']}, skipped: {report['maps_skipped']} {dict(by_main_reason)}")
        print(f"wrote {OUT / 'validation_report.md'} (local only, git-ignored)")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Validate GRID match files and load them into the DuckDB database.")
    ap.add_argument("--grid", default=str(DEFAULT_GRID), help="GRID data folder (has val/, val-ability-supplements/, meta/)")
    ap.add_argument("--folder", help="folder of events_*_grid.jsonl.zst files (default: <grid>/val)")
    ap.add_argument("--supplements", help="folder of ability supplements (default: <grid>/val-ability-supplements)")
    ap.add_argument("--series", nargs="*", help="only these series ids")
    ap.add_argument("--workers", type=int, help="parallel processes (default: CPU cores - 2)")
    ap.add_argument("--force", action="store_true", help="re-read files that are already in the database")
    ap.add_argument("--file", help="load ONE match file from anywhere (events_{id}_grid.jsonl[.zst]), like an upload")
    ap.add_argument("--supplement", help="with --file: its ability supplement ({id}.jsonl[.zst])")
    args = ap.parse_args()
    if args.file:
        con = db.connect(read_only=False)
        if db.schema_version(con) not in (None, db.SCHEMA_VERSION):
            sys.exit("the database has an old schema: run `make db` first")
        db.create_schema(con)
        con.execute("INSERT OR REPLACE INTO db_info VALUES ('schema_version', ?)", [str(db.SCHEMA_VERSION)])
        try:
            report = load_one(con, Path(args.file), Path(args.supplement) if args.supplement else None)
        except UploadError as exc:
            sys.exit(str(exc))
        print(json.dumps(report, indent=1))
        return
    grid = Path(args.grid).expanduser()
    if not args.folder and not (grid / "val").is_dir():
        sys.exit(f"GRID data not found in {grid} (no val/ folder). Clone the starter repo there (see the README's "
                 f"'Quick start for judges'), set GRID_DATA_DIR=/path/to/grid-data, or pass --grid PATH.")
    load(grid, Path(args.folder) if args.folder else grid / "val",
         Path(args.supplements) if args.supplements else grid / "val-ability-supplements",
         set(args.series) if args.series else None, args.workers, args.force)


if __name__ == "__main__":
    main()