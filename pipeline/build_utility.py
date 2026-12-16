"""Recon pipeline, step 3: where does a team's sentinel / controller set up their utility?

Needs pipeline/ingest.py to have run first (it writes the local cache in pipeline/out/).
Writes small summary JSON files that the website's Utility tab draws on the minimap.

One team / map / agent (the original example):
    .venv/bin/python pipeline/build_utility.py --team 3429 --map haven --agent cypher

Batch: every map and every sentinel + controller agent a team played:
    .venv/bin/python pipeline/build_utility.py --batch --teams 79 3429
    .venv/bin/python pipeline/build_utility.py --batch --all          # every team in the data

What it does, step by step:
  1. From the ingested maps (pipeline/out/maps.json) find every valid map the team played on the
     chosen map with someone on the chosen agent, and count the rounds they played on each side.
  2. From the ingest cache (pipeline/out/series/*.json) get, for every ability cast, which round it
     was, which side the team was on, and whether it happened during the buy phase.
  3. Join each cast to the ability supplement (via grid_event_id) to get the precise spot where the
     player was STANDING when they cast it. (Nobody records where the utility itself lands.)
  4. Group nearby casts into "spots", name each spot after the nearest callout from
     valorant-api.com, and build a coarse heatmap grid.
  5. Do the same again per ROUND TYPE of the caster's team (pistol / eco / force / full buy, from
     pipeline/economy.py), so the Utility tab can filter by how much the team spent that round.

Data licence: the GRID data may not be redistributed. The files written to public-data/ (committed)
only hold aggregates: counts, percentages, spot centres (snapped to a coarse 5% grid when a spot has
fewer than 3 casts, so they never give away a single position) and a coarse heatmap grid. Individual cast
positions (used by the "dots" view) go to web/local-data/, which is git-ignored and only served by
`npm run dev` (never included in `npm run build`).

Output:
    public-data/utility/{teamId}/index.json            what's available for this team (maps x agents)
    public-data/utility/{teamId}/{map}_{agent}.json    the aggregates for one map + agent
    web/local-data/utility/{teamId}/{map}_{agent}.json raw cast points (git-ignored, dev only)

Each public file has the "all rounds / all matches" summaries (`abilities`), the same per round type
(`by_round_type`, slimmer), and per-game summable cells (`games`, `zones`, `per_game`) so the website can
show any selection of games ("last match", a custom pick) by adding counts up.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import os
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import zstandard

from economy import ECO_MAX, FULL_MIN, LABELS as ROUND_TYPE_LABELS, PISTOL_ROUNDS, ROUND_TYPES, classify_map

REPO = Path(__file__).resolve().parent.parent
DEFAULT_GRID = REPO.parent / "grid-data"           # sibling folder, never committed
MAPS_JSON = REPO / "pipeline" / "ref" / "valorant-api-maps.json"  # public valorant-api.com data
INGEST_OUT = REPO / "pipeline" / "out"             # local cache written by ingest.py
PUBLIC_OUT = REPO / "public-data" / "utility"      # committed: aggregates only
LOCAL_OUT = REPO / "web" / "local-data" / "utility"   # git-ignored, dev-server only: raw cast points

SETUP_WINDOW_S = 15     # a cast within 15 s of the buy phase ending still counts as "setup"
CLUSTER_RADIUS_CM = 350  # casts within ~3.5 m of a spot's centre belong to that spot
HEATMAP_BINS = 40        # heatmap grid is 40 x 40 over the minimap (~3 m per cell on Haven)
TOP_SPOTS = 8

# Agents whose utility is set up in fixed spots, so a map of cast positions tells a coach something.
# (Roles from valorant-api.com.)
SENTINELS = ["cypher", "killjoy", "chamber", "vyse", "deadlock", "sage", "veto"]
CONTROLLERS = ["omen", "viper", "brimstone", "astra", "harbor", "clove", "miks"]
BATCH_AGENTS = SENTINELS + CONTROLLERS


# ---------------------------------------------------------------- reading files

def read_zst_jsonl(path: Path):
    """Yield one JSON object per line from a .jsonl.zst file."""
    with open(path, "rb") as fh:
        reader = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf-8")
        for line in reader:
            if line.strip():
                yield json.loads(line)


# ---------------------------------------------------------------- map geometry

@dataclass
class MapInfo:
    name: str
    image_url: str
    x_mult: float
    y_mult: float
    x_add: float
    y_add: float
    callouts: list[dict]  # {"name", "region", "x", "y"} in game units

    def to_minimap(self, gx: float, gy: float) -> tuple[float, float]:
        """Game position (cm) -> minimap position as 0-1 fractions of the image.

        valorant-api.com's formula swaps the axes: the image's horizontal axis
        comes from the game's y, and the vertical axis from the game's x.
        (Verified by drawing callouts on the real minimap image.)
        """
        return gy * self.x_mult + self.x_add, gx * self.y_mult + self.y_add

    def callouts_by_distance(self, gx: float, gy: float) -> list[dict]:
        return sorted(self.callouts, key=lambda c: (c["x"] - gx) ** 2 + (c["y"] - gy) ** 2)

    def nearest_callout(self, gx: float, gy: float) -> tuple[dict, float]:
        best = self.callouts_by_distance(gx, gy)[0]
        return best, math.dist((best["x"], best["y"]), (gx, gy))


def load_map(map_name: str) -> MapInfo | None:
    """Minimap conversion + callouts for a map, or None if valorant-api.com has no callouts for it."""
    data = json.loads(MAPS_JSON.read_text())["data"]
    m = next((x for x in data if x["displayName"].lower() == map_name.lower() and x.get("callouts")), None)
    if m is None:
        return None
    callouts = [
        {"name": f'{c["superRegionName"]} {c["regionName"]}', "region": c["superRegionName"],
         "x": c["location"]["x"], "y": c["location"]["y"]}
        for c in m["callouts"]
    ]
    return MapInfo(m["displayName"], m["displayIcon"], m["xMultiplier"], m["yMultiplier"],
                   m["xScalarToAdd"], m["yScalarToAdd"], callouts)


def standing_position(cast: dict) -> dict | None:
    """Best estimate of where the caster stood, following the supplement README."""
    q = cast["quality"]
    if q == "missing_both":
        return None
    if q == "gap_exceeded":  # one frame is far away (player probably died): use the closer frame
        frames = [f for f in (cast["frame_before"], cast["frame_after"]) if f]
        return min(frames, key=lambda f: abs(f["offset_ms"]))["position"]
    return (cast.get("interpolated") or {}).get("position")


# ---------------------------------------------------------------- clustering

def cluster_points(points: list[tuple[float, float]], radius: float) -> list[list[int]]:
    """Simple 'leader' clustering: each point joins the first spot whose centre
    is within `radius`, otherwise it starts a new spot. Then one clean-up pass
    re-assigns every point to its nearest final centre. Returns index lists."""
    centres: list[list[float]] = []
    members: list[list[int]] = []
    for i, (x, y) in enumerate(points):
        for c, m in zip(centres, members):
            if math.dist(c, (x, y)) < radius:
                m.append(i)
                c[0] = sum(points[j][0] for j in m) / len(m)
                c[1] = sum(points[j][1] for j in m) / len(m)
                break
        else:
            centres.append([x, y])
            members.append([i])
    # clean-up pass: nearest centre wins
    final: list[list[int]] = [[] for _ in centres]
    for i, p in enumerate(points):
        k = min(range(len(centres)), key=lambda c: math.dist(centres[c], p))
        final[k].append(i)
    return sorted([m for m in final if m], key=len, reverse=True)


# ---------------------------------------------------------------- summarising

def pct(part: int, whole: int) -> float:
    return round(100 * part / whole, 1) if whole else 0.0


SIDE_WORD = {"defender": "defense", "attacker": "attack"}


def summarise(casts: list[dict], rounds: int, mp: MapInfo, ability: str, side: str, player: str) -> dict:
    """Turn the casts for one ability on one side into the numbers the UI shows."""
    n = len(casts)
    buy = sum(c["in_buy_phase"] for c in casts)
    setup = sum(c["in_buy_phase"] or (c["secs_after_buy"] is not None and c["secs_after_buy"] <= SETUP_WINDOW_S)
                for c in casts)

    pts = [(c["x"], c["y"]) for c in casts]
    spots = []
    for idx in cluster_points(pts, CLUSTER_RADIUS_CM)[:TOP_SPOTS]:
        cx = sum(pts[i][0] for i in idx) / len(idx)
        cy = sum(pts[i][1] for i in idx) / len(idx)
        callout, dist = mp.nearest_callout(cx, cy)
        # second-closest callout tells spots with the same name apart ("C Site, toward C Window")
        toward = mp.callouts_by_distance(cx, cy)[1]["name"]
        u, v = mp.to_minimap(cx, cy)
        # Licence safety (same rule as zones() in build_stats.py): a centre built from 1-2 casts is
        # basically a raw position, so snap it to a coarse 5% grid; bigger spots keep 0.0001 precision.
        if len(idx) < 3:
            u, v = (round(round(w / 0.05) * 0.05, 4) for w in (u, v))
        spots.append({
            "label": callout["name"], "toward": toward, "region": callout["region"],
            "count": len(idx), "pct": pct(len(idx), n),
            "rounds": len({(casts[i]["game_id"], casts[i]["round"]) for i in idx}),
            "x": round(u, 4), "y": round(v, 4),
            "metres_from_callout": round(dist / 100),
        })

    # coarse heatmap: count casts per cell of a HEATMAP_BINS x HEATMAP_BINS grid
    bins = Counter()
    for c in casts:
        u, v = mp.to_minimap(c["x"], c["y"])
        if 0 <= u < 1 and 0 <= v < 1:
            bins[(int(u * HEATMAP_BINS), int(v * HEATMAP_BINS))] += 1

    # which part of the map (A / B / C / Mid ...) gets this utility?
    regions = Counter(mp.nearest_callout(c["x"], c["y"])[0]["region"] for c in casts)
    top_region, top_region_n = regions.most_common(1)[0] if regions else ("-", 0)

    per_round = round(n / rounds, 2) if rounds else 0  # round once so the text and the UI agree
    read = (f"On {SIDE_WORD[side]}, {player} uses {per_round:.1f} {ability.replace('-', ' ')} a round, "
            f"{pct(setup, n):.0f}% before the round really starts. "
            f"{pct(top_region_n, n):.0f}% are used from the {top_region} side of the map"
            + (f", most often near {spots[0]['label']} ({spots[0]['pct']:.0f}%)." if spots else "."))

    return {
        "casts": n,
        "rounds": rounds,
        "rounds_with_cast": len({(c["game_id"], c["round"]) for c in casts}),
        "per_round": round(per_round, 2),
        "buy_phase_pct": pct(buy, n),
        "setup_pct": pct(setup, n),
        "regions": [{"region": r, "count": k, "pct": pct(k, n)} for r, k in regions.most_common()],
        "spots": spots,
        "heatmap": {"bins": HEATMAP_BINS, "cells": [[i, j, k] for (i, j), k in sorted(bins.items())]},
        "read": read,
    }


def per_game_cells(c: Combo, casts: list[dict], mp: MapInfo, round_type: dict, game_key: dict):
    """Per-game aggregates the website can add up for any set of games (the Utility tab's match scope).

    games    [{key, date, event, opponent, score: [us, them], won, rounds: {round type: {side: n}}}], newest first
    zones    [[callout name, region], ...]  (spots for a game selection are grouped by nearest callout, and
             drawn at the callout's own public position, so no cast position is published)
    per_game {game key: {ability: {side: {round type: [casts, buy phase casts, setup casts, rounds with a cast,
             [[heatmap col, row, count], ...], [[zone index, casts, rounds], ...]]}}}}
    Every number in a cell is a count over distinct rounds of one game, so summing cells is exact.
    """
    games = []
    for m in sorted(c.maps, key=lambda m: m["date"], reverse=True):
        us = next(t for t in m["teams"] if t["id"] == c.team_id)
        them = next((t for t in m["teams"] if t["id"] != c.team_id), {"name": "?", "score": 0})
        rounds: dict[str, Counter] = defaultdict(Counter)
        for n, _w, sides in m["round_log"]:
            if c.team_id in sides:
                rounds[round_type.get((m["game_id"], n), "unknown")][sides[c.team_id]] += 1
        games.append({"key": game_key[m["game_id"]], "date": m["date"], "event": m["event"],
                      "opponent": them["name"], "score": [us["score"], them["score"]],
                      "won": m["winner"] == c.team_id, "rounds": {rt: dict(v) for rt, v in rounds.items()}})

    zone_idx: dict[str, int] = {}
    zones: list[list[str]] = []
    groups: dict[tuple, list[dict]] = defaultdict(list)
    for x in casts:
        groups[(game_key[x["game_id"]], x["ability"], x["side"], x["round_type"])].append(x)
    per_game: dict = {}
    for (gk, ability, side, rt), sel in sorted(groups.items()):
        buy = sum(x["in_buy_phase"] for x in sel)
        setup = sum(x["in_buy_phase"] or (x["secs_after_buy"] is not None and x["secs_after_buy"] <= SETUP_WINDOW_S)
                    for x in sel)
        bins: Counter = Counter()
        zc: Counter = Counter()
        zr: dict[int, set] = defaultdict(set)
        for x in sel:
            u, v = mp.to_minimap(x["x"], x["y"])
            if 0 <= u < 1 and 0 <= v < 1:
                bins[(int(u * HEATMAP_BINS), int(v * HEATMAP_BINS))] += 1
            co = mp.nearest_callout(x["x"], x["y"])[0]
            if co["name"] not in zone_idx:
                zone_idx[co["name"]] = len(zones)
                zones.append([co["name"], co["region"]])
            zi = zone_idx[co["name"]]
            zc[zi] += 1
            zr[zi].add(x["round"])
        per_game.setdefault(gk, {}).setdefault(ability, {}).setdefault(side, {})[rt] = [
            len(sel), int(buy), int(setup), len({x["round"] for x in sel}),
            [[i, j, k] for (i, j), k in sorted(bins.items())],
            [[zi, k, len(zr[zi])] for zi, k in zc.most_common()],
        ]
    return games, zones, per_game


def slim(s: dict) -> dict:
    """Smaller copy of a summary for the per-round-type split (it multiplies the file count by up to 4):
    top 5 spots without the fields the UI doesn't use, and no "read" sentence (the UI writes its own)."""
    keep = ("label", "toward", "count", "pct", "rounds", "x", "y")
    return {**{k: v for k, v in s.items() if k != "read"},
            "spots": [{k: sp[k] for k in keep} for sp in s["spots"][:5]]}


# ---------------------------------------------------------------- finding the casts

@dataclass
class Combo:
    """One team + map + agent we want a utility file for."""
    team_id: str
    team_name: str
    map_name: str
    agent: str
    maps: list[dict]                          # ingested map summaries
    players: dict[tuple[str, str], str]       # (game_id, player_id) -> player name on this agent

    @property
    def key(self) -> str:
        return f"{self.team_id}/{self.map_name}_{self.agent.replace('/', '')}"


def load_ingested_maps() -> list[dict]:
    path = INGEST_OUT / "maps.json"
    if not path.exists():
        raise SystemExit("pipeline/out/maps.json is missing: run `.venv/bin/python pipeline/ingest.py` first")
    return sorted(json.loads(path.read_text()), key=lambda m: m["date"])


def find_combos(maps: list[dict], teams: set[str] | None, map_filter: str | None,
                agents: list[str]) -> list[Combo]:
    """Every (team, map, agent) with at least one valid map that has ability data."""
    combos: dict[tuple, Combo] = {}
    for m in maps:
        if not m["has_supplement"] or (map_filter and m["map"] != map_filter.lower()):
            continue
        for t in m["teams"]:
            if teams and t["id"] not in teams:
                continue
            for p in t["players"]:
                if p["agent"] not in agents:
                    continue
                c = combos.setdefault((t["id"], m["map"], p["agent"]),
                                      Combo(t["id"], t["name"], m["map"], p["agent"], [], {}))
                if not c.maps or c.maps[-1]["game_id"] != m["game_id"]:
                    c.maps.append(m)
                c.team_name = t["name"]  # latest name wins (maps are sorted by date)
                c.players[(m["game_id"], p["id"])] = p["name"]
    return list(combos.values())


def collect_series(args: tuple[str, str, dict]) -> dict[str, list]:
    """Process-pool worker: all wanted casts in one series, grouped by combo key.

    `wanted` maps "game_id|player_id" -> [combo keys]. Returns {combo key: [cast dicts]} plus
    "_dropped": {combo key: {reason: count}} for casts we couldn't use.
    """
    series_id, grid, wanted = args
    sup = Path(grid) / "val-ability-supplements" / f"{series_id}.jsonl.zst"
    if not sup.exists():
        return {}
    cache = json.loads((INGEST_OUT / "series" / f"{series_id}.json").read_text())
    context = cache["casts"]   # grid_event_id -> [game_id, round, side, team_id, player_id, in_buy, secs_after_buy]
    out: dict[str, list] = defaultdict(list)
    dropped: dict[str, Counter] = defaultdict(Counter)
    for cast in read_zst_jsonl(sup):
        keys = wanted.get(f'{cast["game_id"]}|{cast["player_id"]}')
        if not keys:
            continue
        ctx = context.get(cast["grid_event_id"]) if cast["in_grid"] else None
        pos = standing_position(cast) if ctx else None
        if pos is None:
            reason = ("not_in_grid_feed" if not cast["in_grid"]       # no round/side info
                      else "no_round_context" if ctx is None else "no_position")
            for k in keys:
                dropped[k][reason] += 1
            continue
        row = {"game_id": ctx[0], "round": ctx[1], "side": ctx[2], "player_id": cast["player_id"],
               "in_buy_phase": bool(ctx[5]), "secs_after_buy": ctx[6], "ability": cast["ability"],
               "x": pos["x"], "y": pos["y"], "quality": cast["quality"]}
        for k in keys:
            out[k].append(row)
    result: dict = dict(out)
    result["_dropped"] = {k: dict(v) for k, v in dropped.items()}
    return result


# ---------------------------------------------------------------- writing one combo

def write_combo(c: Combo, casts: list[dict], dropped: Counter, mp: MapInfo) -> tuple[dict, dict]:
    """Summarise one team/map/agent and write its public + local files. Returns (index entry, summary)."""
    # round type of THIS team in every round of these maps (pistol / eco / force / full, see economy.py)
    round_type: dict[tuple[str, int], str] = {}
    for m in c.maps:
        for n, teams in classify_map(m).items():
            round_type[(m["game_id"], n)] = (teams.get(c.team_id) or {}).get("type") or "unknown"
    # casts from a round ingest.py dropped (a remade round GRID never finished) don't count: that round
    # isn't in the round totals either, and it has no round type
    kept = [x for x in casts if (x["game_id"], x["round"]) in round_type]
    if len(kept) < len(casts):
        dropped = Counter(dropped)
        dropped["round_dropped"] += len(casts) - len(kept)
    casts = kept
    for cast in casts:
        cast["player"] = c.players.get((cast["game_id"], cast["player_id"]), "?")
        cast["round_type"] = round_type[(cast["game_id"], cast["round"])]
    rounds_per_side: Counter = Counter()
    rounds_by_type: dict[str, Counter] = defaultdict(Counter)
    for m in c.maps:
        for n, _winner, sides in m["round_log"]:
            if c.team_id in sides:
                rounds_per_side[sides[c.team_id]] += 1
                rounds_by_type[round_type.get((m["game_id"], n), "unknown")][sides[c.team_id]] += 1

    players = Counter(cast["player"] for cast in casts)
    main_player = players.most_common(1)[0][0] if players else next(iter(c.players.values()), c.agent)
    game_key = {m["game_id"]: f'{m["series_id"]}_{m["game_number"]}' for m in c.maps}
    games, zones, per_game = per_game_cells(c, casts, mp, round_type, game_key)

    abilities: dict[str, dict] = {}
    local_points: dict[str, dict] = {}
    for ability in sorted({cast["ability"] for cast in casts}):
        abilities[ability], local_points[ability] = {}, {}
        for side in ("defender", "attacker"):
            sel = [x for x in casts if x["ability"] == ability and x["side"] == side]
            if not sel:
                continue
            abilities[ability][side] = summarise(sel, rounds_per_side[side], mp, ability, side, main_player)
            local_points[ability][side] = [
                [*(round(v, 4) for v in mp.to_minimap(x["x"], x["y"])), int(x["in_buy_phase"]), x["round_type"],
                 game_key[x["game_id"]]]
                for x in sel
            ]
    # the same summaries split by the team's round type (only types with at least one cast)
    by_round_type: dict[str, dict] = {}
    for rt in ROUND_TYPES:
        for ability in abilities:
            for side in ("defender", "attacker"):
                sel = [x for x in casts if x["ability"] == ability and x["side"] == side and x["round_type"] == rt]
                if sel:
                    by_round_type.setdefault(rt, {}).setdefault(ability, {})[side] = slim(summarise(
                        sel, rounds_by_type[rt][side], mp, ability, side, main_player))

    team_dir, name = c.key.split("/")
    summary = {
        "team": {"id": c.team_id, "name": c.team_name},
        "map": {"name": mp.name},
        "agent": c.agent,
        "players": [{"name": p, "casts": k} for p, k in players.most_common()],
        "sample": {
            "maps": len(c.maps),
            "series": len({m["series_id"] for m in c.maps}),
            "events": sorted({m["event"] for m in c.maps}),
            "first": c.maps[0]["date"], "last": c.maps[-1]["date"],
            "rounds": dict(rounds_per_side),
            # {round type: {side: rounds}}; types add up to "rounds" ("unknown" = no buy snapshot)
            "rounds_by_type": {rt: dict(v) for rt, v in rounds_by_type.items()},
            "casts_by_type": dict(Counter(x["round_type"] for x in casts)),
            "casts_used": len(casts),
            "casts_skipped": dict(dropped),
        },
        "settings": {"setup_window_s": SETUP_WINDOW_S, "cluster_radius_m": CLUSTER_RADIUS_CM / 100,
                     "round_types": {"pistol_rounds": list(PISTOL_ROUNDS), "eco_max": ECO_MAX, "full_min": FULL_MIN,
                                     "labels": ROUND_TYPE_LABELS}},
        "abilities": abilities,
        "by_round_type": by_round_type,
        # match scope (the "which games" filter): every game in this sample, newest first, and summable
        # per-game cells; see per_game_cells()
        "games": games,
        "zones": zones,
        "per_game": per_game,
        "note": "Positions are where the player was standing when they used the ability, not where it landed.",
    }
    (PUBLIC_OUT / team_dir).mkdir(parents=True, exist_ok=True)
    (PUBLIC_OUT / team_dir / f"{name}.json").write_text(json.dumps(summary, separators=(",", ":")))
    (LOCAL_OUT / team_dir).mkdir(parents=True, exist_ok=True)
    (LOCAL_OUT / team_dir / f"{name}.json").write_text(json.dumps(
        {"format": "[x, y, in_buy_phase, round_type, game key] in 0-1 minimap coords", "points": local_points}, separators=(",", ":")))
    return {
        "map": c.map_name, "agent": c.agent, "file": f"{name}.json",
        "maps": len(c.maps), "rounds": dict(rounds_per_side), "casts": len(casts),
        "players": [p for p, _ in players.most_common()],
        "abilities": {a: {s: v["casts"] for s, v in sides.items()} for a, sides in abilities.items()},
    }, summary


def write_team_index(team_id: str, team_name: str, entries: list[dict]) -> None:
    """public-data/utility/{team}/index.json: merges with what's already there (single-combo runs)."""
    path = PUBLIC_OUT / team_id / "index.json"
    old = json.loads(path.read_text())["entries"] if path.exists() else []
    merged = {(e["map"], e["agent"]): e for e in old}
    merged.update({(e["map"], e["agent"]): e for e in entries})
    rows = sorted(merged.values(), key=lambda e: (e["map"], -e["maps"], e["agent"]))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"team": {"id": team_id, "name": team_name}, "entries": rows}, indent=1))


# ---------------------------------------------------------------- main

def build(grid: Path, teams: set[str] | None, map_filter: str | None, agents: list[str],
          workers: int | None = None, verbose: bool = False) -> None:
    t0 = time.time()
    maps = load_ingested_maps()
    combos = [c for c in find_combos(maps, teams, map_filter, agents) if load_map(c.map_name)]
    if not combos:
        print("nothing to build (no valid maps with ability data for that team / map / agent)")
        return
    print(f"{len(combos)} team/map/agent combinations from {len({c.team_id for c in combos})} team(s)")

    # which casts each series must deliver: "game|player" -> combo keys
    per_series: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for c in combos:
        game_series = {m["game_id"]: m["series_id"] for m in c.maps}
        for (gid, pid) in c.players:
            per_series[game_series[gid]][f"{gid}|{pid}"].append(c.key)

    casts: dict[str, list] = defaultdict(list)
    dropped: dict[str, Counter] = defaultdict(Counter)
    jobs = [(sid, str(grid), dict(w)) for sid, w in per_series.items()]
    with ProcessPoolExecutor(max_workers=workers or max(1, (os.cpu_count() or 2) - 2)) as pool:
        for result in pool.map(collect_series, jobs, chunksize=4):
            for key, d in result.pop("_dropped", {}).items():
                dropped[key].update(d)
            for key, rows in result.items():
                casts[key].extend(rows)
    print(f"read {len(jobs)} ability supplements ({time.time() - t0:.0f} s)")

    map_cache: dict[str, MapInfo] = {}
    by_team: dict[str, list] = defaultdict(list)
    names: dict[str, str] = {}
    for c in sorted(combos, key=lambda c: c.key):
        mp = map_cache.setdefault(c.map_name, load_map(c.map_name))  # type: ignore[arg-type]
        entry, summary = write_combo(c, casts[c.key], dropped[c.key], mp)
        by_team[c.team_id].append(entry)
        names[c.team_id] = c.team_name
        if verbose:
            print(f"{c.team_name} on {mp.name} with {c.agent}: {entry['maps']} maps, {entry['casts']} casts")
            for ability, sides in summary["abilities"].items():
                for side, s in sides.items():
                    top = ", ".join(f"{sp['label']} {sp['pct']:.0f}%" for sp in s["spots"][:3])
                    print(f"  {ability:12s} {side:8s} {s['casts']:3d} casts / {s['rounds']} rounds = "
                          f"{s['per_round']}/round, buy phase {s['buy_phase_pct']}%, setup {s['setup_pct']}% | {top}")
    for tid, entries in by_team.items():
        write_team_index(tid, names[tid], entries)
    print(f"wrote {len(combos)} files to {PUBLIC_OUT} (aggregates, safe to commit) "
          f"and {LOCAL_OUT} (raw points, git-ignored) in {time.time() - t0:.0f} s")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--team", default="3429", help="GRID team id (3429 = Cloud9 GC, 79 = Cloud9)")
    ap.add_argument("--map", default="haven", help="map name, e.g. haven, lotus")
    ap.add_argument("--agent", default="cypher", help="agent name, e.g. cypher, killjoy, vyse")
    ap.add_argument("--batch", action="store_true", help="every map + sentinel/controller agent for --teams")
    ap.add_argument("--teams", nargs="*", default=["79", "3429"], help="team ids for --batch")
    ap.add_argument("--all", action="store_true", help="with --batch: every team in the data")
    ap.add_argument("--agents", nargs="*", default=BATCH_AGENTS, help="agents for --batch")
    ap.add_argument("--grid", default=str(DEFAULT_GRID), help="path to the GRID data folder")
    ap.add_argument("--workers", type=int, help="parallel processes (default: CPU cores - 2)")
    args = ap.parse_args()
    if args.batch:
        build(Path(args.grid), None if args.all else set(args.teams), None,
              [a.lower() for a in args.agents], args.workers)
    else:
        build(Path(args.grid), {args.team}, args.map, [args.agent.lower()], args.workers, verbose=True)


if __name__ == "__main__":
    main()
