"""Recon pipeline, step 1: turn a folder of GRID match files into clean per-map summaries.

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
    Anything else is skipped and the reason is written to the validation report.

HOW THIS IS MEANT TO BE REUSED
    `ingest_series(events_path, supplement_path=None)` handles exactly one match and needs nothing
    except the files themselves (team names, tournament and dates all come from the feed). The
    pre-loaded data set is just this function run over every file in a folder; a future
    "upload a match" feature can call the same function on an uploaded file.

OUTPUT (all git-ignored, never committed; it is derived from the licensed GRID data)
    pipeline/out/series/{seriesId}.json   one file per match: map summaries, skipped maps, and the
                                          round/side context of every ability cast (used by
                                          build_utility.py so it doesn't have to re-read the feed)
    pipeline/out/maps.json                every valid map summary in one list (input to build_teams.py)
    pipeline/out/validation_report.json   counts of valid / skipped maps and why
    pipeline/out/validation_report.md     the same, readable

Run (about 2-3 minutes for all 857 matches on a laptop, it uses every CPU core):
    .venv/bin/python pipeline/ingest.py                    # everything in ../grid-data/val
    .venv/bin/python pipeline/ingest.py --series 2972877   # just one match
"""
from __future__ import annotations

import argparse
import json
import os
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

from common import DEFAULT_GRID, OUT, patch_major, read_csv, read_zst_lines, to_seconds
from economy import team_buys

# Bump this when the cache format changes so old cache files get rebuilt.
CACHE_VERSION = 6

# Only envelopes containing one of these event types get JSON-parsed. Everything else
# (damage, item pickups, clock ticks...) is skipped with a cheap substring check, which
# makes ingesting the whole data set several times faster.
WANTED = (
    "grid-started-feed", "tournament-started-series", "series-started-game", "series-!started-game",
    "game-started-round", "round-ended-freezetime", "team-won-round", "game-ended-round",
    "player-killed-player", "team-won-game", "series-ended-game", "player-used-ability",
)
WANTED_QUOTED = tuple(f'"{t}"' for t in WANTED)

# A map needs a buy-phase snapshot for at least this share of its rounds.
MIN_BUY_SNAPSHOT_SHARE = 0.8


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


# ---------------------------------------------------------------- one map, while reading

class MapState:
    """Everything we collect about one map (GRID 'game') while streaming the feed."""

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
        self.economy: dict[int, dict] = {}                   # round no -> economy.team_buys() at end of buy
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


# ---------------------------------------------------------------- one match

def ingest_series(events_path: Path, supplement_path: Path | None = None) -> dict:
    """Read one match (events file + optional ability supplement) and return its summary.

    Returns {"series": {...}, "maps": [valid map summaries], "skipped": [{game_id, map, reasons}],
             "casts": {grid_event_id: [game_id, round, side, team_id, player_id, in_buy_phase, secs_after_buy]}}
    """
    events_path = Path(events_path)
    series_id = series_id_from_path(events_path)
    series = {"id": series_id, "tournament": "", "event": "", "league": "", "region": "",
              "format": "", "started_at": None, "valid": None, "sessions": 0,
              "has_supplement": bool(supplement_path and Path(supplement_path).exists())}

    maps: dict[str, MapState] = {}     # game id -> collected state (all sessions)
    rolled_back: set[str] = set()
    session = 0
    casts: dict[str, list] = {}

    def game_of(ev: dict, gid: str | None = None) -> MapState | None:
        game = find_game(ev.get("seriesState"), gid)
        if not game or not game.get("id"):
            return None
        key = game["id"]
        if key not in maps:
            maps[key] = MapState(key, session)
        return maps[key]

    for line in read_zst_lines(events_path):
        if not any(k in line for k in WANTED_QUOTED):
            continue
        envelope = json.loads(line)
        t = to_seconds(envelope["occurredAt"])
        for ev in envelope["events"]:
            kind = ev["type"]
            state = ev.get("seriesState") or {}
            if ev.get("includesFullState") and state:
                # series-level info lives on every full state; keep the latest
                series["format"] = state.get("format") or series["format"]
                series["started_at"] = series["started_at"] or state.get("startedAt")
                if "valid" in state:
                    series["valid"] = state["valid"]

            if kind == "grid-started-feed":
                session += 1
                series["sessions"] = session
            elif kind == "tournament-started-series":
                series["tournament"] = (ev["actor"].get("state") or {}).get("name", "")
            elif kind == "series-!started-game":
                rolled_back.add(ev["target"]["id"])
            elif kind == "series-started-game":
                m = game_of(ev, ev["target"].get("id") if ev["target"].get("type") == "game" else None)
                if m and ev.get("includesFullState"):
                    m.read_full_game(find_game(state, m.game_id) or {})
            elif kind == "game-started-round":
                m = game_of(ev)
                if not m:
                    continue
                g = ev["actor"].get("state") or {}
                m.read_full_game(g)
                n = (ev["target"].get("state") or {}).get("sequenceNumber")
                if n is None:
                    continue
                m.current_round, m.buy_end = n, None
                sides = {tm["id"]: tm["side"] for tm in g.get("teams") or [] if tm.get("side")}
                m.rounds[n] = {"sides": sides, "winner": None, "win_type": None}  # a replayed round overwrites
            elif kind == "round-ended-freezetime":
                m = game_of(ev)
                if m and m.current_round is not None:
                    m.buy_end = t
                    if ev.get("includesFullState"):
                        m.buy_snapshots.add(m.current_round)
                        buys = team_buys(find_game(state, m.game_id) or {})
                        if buys:
                            m.economy[m.current_round] = buys
            elif kind == "team-won-round":
                m = game_of(ev)
                n = (ev["target"].get("state") or {}).get("sequenceNumber")
                if not m or n is None:
                    continue
                rnd = m.rounds.setdefault(n, {"sides": {}, "winner": None, "win_type": None})
                rnd["winner"] = ev["actor"]["id"]
                rnd["win_type"] = ((ev["actor"].get("state") or {}).get("round") or {}).get("winType")
                side = (ev["actor"].get("state") or {}).get("side")
                if side and ev["actor"]["id"] not in rnd["sides"]:
                    rnd["sides"][ev["actor"]["id"]] = side
            elif kind == "game-ended-round":
                m = game_of(ev)
                if m:
                    m.read_full_game(ev["actor"].get("state") or {})
            elif kind == "player-killed-player":
                m = game_of(ev)
                if m:
                    m.kills += 1
            elif kind == "team-won-game":
                m = game_of(ev, ev["target"].get("id"))
                if m:
                    m.winner = ev["actor"]["id"]
            elif kind == "series-ended-game":
                m = game_of(ev, (ev["actor"].get("stateDelta") or {}).get("games", [{}])[0].get("id"))
                if m and ev.get("includesFullState"):
                    m.read_full_game(find_game(state, m.game_id) or {})
            elif kind == "player-used-ability":
                m = game_of(ev)
                actor = ev["actor"].get("state") or {}
                if not m or m.current_round is None or not actor.get("teamId"):
                    continue
                in_buy = m.buy_end is None or t < m.buy_end
                casts[ev["id"]] = [m.game_id, m.current_round, actor.get("side"), actor["teamId"],
                                   ev["actor"]["id"], int(in_buy),
                                   None if m.buy_end is None else round(t - m.buy_end, 1)]

    # fill in the sides of rounds where only the winner's side was known
    for m in maps.values():
        for rnd in m.rounds.values():
            if len(rnd["sides"]) == 1 and len(m.teams) == 2:
                (tid, side), = rnd["sides"].items()
                other = next(x for x in m.teams if x != tid)
                rnd["sides"][other] = "defender" if side == "attacker" else "attacker"

    series["event"] = series["tournament"].split(" (")[0]
    series["league"] = league_of(series["event"])
    series["region"] = region_of(series["league"])

    valid, skipped = [], []
    for m in sorted(maps.values(), key=lambda x: (x.session, x.number or 0)):
        reasons = validate_map(m, rolled_back)
        if reasons:
            skipped.append({"series_id": series_id, "game_id": m.game_id, "map": m.map_name, "reasons": reasons})
        else:
            valid.append(summarise_map(m, series))

    # drop cast context for maps we didn't keep
    keep = {v["game_id"] for v in valid}
    casts = {k: v for k, v in casts.items() if v[0] in keep}
    return {"cache_version": CACHE_VERSION, "series": series, "maps": valid, "skipped": skipped, "casts": casts}


def summarise_map(m: MapState, series: dict) -> dict:
    """The normalized per-map summary everything else is built from."""
    teams = []
    for tid, name in m.teams.items():
        played = Counter(r["sides"][tid] for r in m.rounds.values())
        won = Counter(r["sides"][tid] for r in m.rounds.values() if r["winner"] == tid)
        teams.append({
            "id": tid, "name": name,
            "score": sum(1 for r in m.rounds.values() if r["winner"] == tid),
            "first_side": m.rounds[min(m.rounds)]["sides"][tid],
            "rounds": {side: {"played": played.get(side, 0), "won": won.get(side, 0)} for side in ("attacker", "defender")},
            "pistols": {"played": sum(1 for n in (1, 13) if n in m.rounds),
                        "won": sum(1 for n in (1, 13) if n in m.rounds and m.rounds[n]["winner"] == tid)},
            "players": [{"id": pid, "name": p["name"], "agent": p["agent"]}
                        for pid, p in sorted(m.players[tid].items(), key=lambda kv: kv[1]["name"].lower())
                        if p["agent"]],  # skip inactive bench players
        })
    return {
        "series_id": series["id"], "game_id": m.game_id, "game_number": m.number,
        "map": m.map_name, "date": m.started_at or series["started_at"],
        # game patch from GRID's titleVersion ("12.07") and its big patch ("12"); see fill_patches()
        "patch": m.patch, "patch_major": patch_major(m.patch),
        "tournament": series["tournament"], "event": series["event"], "league": series["league"],
        "region": series["region"], "series_valid": series["valid"], "has_supplement": series["has_supplement"],
        "winner": m.winner, "rounds_played": len(m.rounds), "kills": m.kills, "warnings": m.warnings,
        "teams": teams,
        # round-by-round winner and sides (local cache only, used for utility per-round stats)
        "round_log": [[n, r["winner"], r["sides"]] for n, r in sorted(m.rounds.items())],
        # end-of-buy money per round: {round: {team: [loadout sum, money sum, players, inventory-fallback players]}}
        # (local cache only; pipeline/economy.py turns it into pistol / eco / force / full buy)
        "economy": {str(n): m.economy[n] for n in sorted(m.rounds) if n in m.economy},
    }


# ---------------------------------------------------------------- a whole folder

def _work(args: tuple[str, str | None, str]) -> tuple[str, dict | None, str | None]:
    """Process-pool worker: ingest one series and write its cache file."""
    events, supplement, out_dir = args
    sid = series_id_from_path(Path(events))
    try:
        result = ingest_series(Path(events), Path(supplement) if supplement else None)
    except Exception as exc:  # a broken file must not stop the other 856
        return sid, None, f"{type(exc).__name__}: {exc}"
    (Path(out_dir) / f"{sid}.json").write_text(json.dumps(result, separators=(",", ":")))
    return sid, {k: result[k] for k in ("series", "maps", "skipped")}, None


def find_match_files(folder: Path, supplements: Path | None) -> list[tuple[Path, Path | None]]:
    """Every events file in `folder`, paired with its ability supplement if there is one."""
    pairs = []
    for events in sorted(folder.glob("events_*_grid.jsonl.zst")):
        sup = supplements / f"{series_id_from_path(events)}.jsonl.zst" if supplements else None
        pairs.append((events, sup if sup and sup.exists() else None))
    return pairs


def ingest_folder(folder: Path, supplements: Path | None, only: set[str] | None = None,
                  workers: int | None = None, force: bool = False) -> dict:
    series_dir = OUT / "series"
    series_dir.mkdir(parents=True, exist_ok=True)
    pairs = find_match_files(folder, supplements)
    if only:
        pairs = [p for p in pairs if series_id_from_path(p[0]) in only]

    results: dict[str, dict] = {}
    todo = []
    for events, sup in pairs:
        sid = series_id_from_path(events)
        cached = series_dir / f"{sid}.json"
        if not force and cached.exists() and cached.stat().st_mtime > events.stat().st_mtime:
            data = json.loads(cached.read_text())
            if data.get("cache_version") == CACHE_VERSION:
                results[sid] = {k: data[k] for k in ("series", "maps", "skipped")}
                continue
        todo.append((str(events), str(sup) if sup else None, str(series_dir)))

    errors: dict[str, str] = {}
    t0 = time.time()
    print(f"{len(pairs)} match files, {len(results)} cached, {len(todo)} to read")
    with ProcessPoolExecutor(max_workers=workers or max(1, (os.cpu_count() or 2) - 2)) as pool:
        for i, (sid, res, err) in enumerate(pool.map(_work, todo, chunksize=1), 1):
            if err:
                errors[sid] = err
            else:
                results[sid] = res
            if i % 50 == 0 or i == len(todo):
                print(f"  {i}/{len(todo)} read ({time.time() - t0:.0f} s)")
    if only:  # a partial run must not overwrite the full maps.json / report
        for sid, r in sorted(results.items()):
            print(f"  {sid}: {len(r['maps'])} valid maps, skipped: {[(s['map'], s['reasons']) for s in r['skipped']]}")
        return {}
    return write_outputs(results, errors, folder.parent)


def fill_patches(all_maps: list[dict], grid: Path) -> dict:
    """Every map gets its patch from the feed (titleVersion). If the feed had none, fall back to GRID's
    meta/games.csv (column `patch`). Returns counts for the report, incl. feed vs. CSV disagreements."""
    csv_path = grid / "meta" / "games.csv"
    by_game = {r["game_id"]: r.get("patch") for r in read_csv(csv_path) if r.get("title") == "val"} if csv_path.exists() else {}
    stats = Counter()
    for m in all_maps:
        meta = by_game.get(m["game_id"])
        if m.get("patch"):
            stats["from_feed"] += 1
            if meta and meta != m["patch"]:
                stats["feed_differs_from_games_csv"] += 1
        elif meta:
            m["patch"], stats["from_games_csv"] = meta, stats["from_games_csv"] + 1
        else:
            stats["unknown"] += 1
        m["patch_major"] = patch_major(m.get("patch"))
    return dict(stats)


def write_outputs(results: dict[str, dict], errors: dict[str, str], grid: Path = DEFAULT_GRID) -> dict:
    all_maps = [m for sid in sorted(results) for m in results[sid]["maps"]]
    patch_sources = fill_patches(all_maps, grid)
    skipped = [s for sid in sorted(results) for s in results[sid]["skipped"]]
    reasons = Counter(r for s in skipped for r in s["reasons"])
    by_main_reason = Counter(s["reasons"][0] for s in skipped)
    no_valid_maps = sorted(sid for sid, r in results.items() if not r["maps"])
    report = {
        "generated": datetime.now().isoformat(timespec="seconds"),
        "match_definition": "one match = one GRID series = events file (required) + ability supplement (optional)",
        "series_read": len(results),
        "series_failed_to_read": errors,
        "series_with_no_valid_maps": no_valid_maps,
        "series_marked_invalid_by_grid": sorted(sid for sid, r in results.items() if r["series"]["valid"] is False),
        "maps_valid": len(all_maps),
        "maps_valid_from_grid_invalid_series": sum(1 for m in all_maps if m["series_valid"] is False),
        "maps_valid_with_ability_supplement": sum(1 for m in all_maps if m["has_supplement"]),
        "patch_sources": patch_sources,
        "maps_by_big_patch": dict(sorted(Counter(m["patch_major"] or "?" for m in all_maps).items())),
        "maps_valid_with_warnings": [{"series_id": m["series_id"], "map": m["map"], "warnings": m["warnings"]}
                                     for m in all_maps if m["warnings"]],
        "maps_skipped": len(skipped),
        "skipped_by_first_reason": dict(by_main_reason.most_common()),
        "skip_reasons_all": dict(reasons.most_common()),
        "skipped_maps": skipped,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "maps.json").write_text(json.dumps(all_maps, separators=(",", ":")))
    (OUT / "validation_report.json").write_text(json.dumps(report, indent=1))

    md = [
        "# Recon ingest: validation report", "",
        f"Generated {report['generated']}. {report['match_definition']}.", "",
        f"- Matches (series) read: **{report['series_read']}** (failed to read: {len(errors)})",
        f"- Valid maps: **{report['maps_valid']}** ({report['maps_valid_with_ability_supplement']} with ability data)",
        f"- Patch: {patch_sources}; valid maps per big patch: {report['maps_by_big_patch']}",
        f"- Skipped maps: **{report['maps_skipped']}**",
        f"- Valid maps kept with a warning (one unfinished round dropped): {len(report['maps_valid_with_warnings'])}",
        f"- Matches with no valid map at all: {len(no_valid_maps)}",
        f"- Matches GRID marked invalid: {len(report['series_marked_invalid_by_grid'])} "
        f"(their maps are still checked one by one; {report['maps_valid_from_grid_invalid_series']} passed)", "",
        "## Why maps were skipped (main reason)", "",
        *[f"- {r}: {n}" for r, n in by_main_reason.most_common()], "",
        "## Skipped maps", "", "| series | map | game id | reasons |", "|---|---|---|---|",
        *[f"| {s['series_id']} | {s['map'] or '?'} | {s['game_id']} | {'; '.join(s['reasons'])} |" for s in skipped],
    ]
    (OUT / "validation_report.md").write_text("\n".join(md) + "\n")
    print(f"valid maps: {report['maps_valid']}, skipped: {report['maps_skipped']} {dict(by_main_reason)}")
    print(f"wrote {OUT / 'maps.json'} and {OUT / 'validation_report.md'} (local only, git-ignored)")
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description="Validate GRID match files and build per-map summaries.")
    ap.add_argument("--grid", default=str(DEFAULT_GRID), help="GRID data folder (has val/ and val-ability-supplements/)")
    ap.add_argument("--folder", help="folder of events_*_grid.jsonl.zst files (default: <grid>/val)")
    ap.add_argument("--supplements", help="folder of ability supplements (default: <grid>/val-ability-supplements)")
    ap.add_argument("--series", nargs="*", help="only these series ids")
    ap.add_argument("--workers", type=int, help="parallel processes (default: CPU cores - 2)")
    ap.add_argument("--force", action="store_true", help="ignore the cache and re-read every file")
    args = ap.parse_args()
    grid = Path(args.grid)
    ingest_folder(Path(args.folder) if args.folder else grid / "val",
                  Path(args.supplements) if args.supplements else grid / "val-ability-supplements",
                  set(args.series) if args.series else None, args.workers, args.force)


if __name__ == "__main__":
    main()
