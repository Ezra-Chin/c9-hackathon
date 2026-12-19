"""Where does a team's player on each agent use their utility? Computed live from the database (api.py).

What it does, step by step (team_utility):
  1. From the valid maps (db.map_summaries) find every map + agent the team played (every agent: sentinels,
     controllers, initiators, duelists), and count the rounds they played on each side.
  2. From the database's ability_casts table get every supplement cast of those players with its round,
     the team's side and whether it happened during the buy phase (the supplement row is joined to its
     main-feed event by GRID event id), and the precise spot where the player was STANDING when they
     cast it. (Nobody records where the utility itself lands.)
  3. Group nearby casts into "spots", name each spot after the nearest callout from
     valorant-api.com, and build a coarse heatmap grid.
  4. Do the same again per ROUND TYPE of the caster's team (pistol / eco / force / full buy:
     team_rounds.round_type, see economy.py), so the Utility tab can filter by how much the team spent, and for
     the team's BONUS rounds (round 3 / 15 after winning pistol + conversion; economy.BONUS_SQL). "bonus" is an
     extra key next to the four types: a bonus round is also counted under its own type, so never add it to them.

The spot clustering depends on the order the casts are read in. Casts are read series by series in one fixed
global order (series_order(): the order a full run over every team meets the series), so a team's spots don't
depend on which other teams were asked for first.

Served as (all local; the per-cast points never leave this machine):
    /api/utility/{teamId}                      what's available for this team (maps x agents): `entries`
    /api/utility/{teamId}/{map}_{agent}.json   the aggregates for one map + agent
    /api/utility/{teamId}/{map}_{agent}.json/points   raw cast points for the "dots" view

Each summary has the "all rounds / all matches" numbers (`abilities`), the same per round type
(`by_round_type`, slimmer), and per-game summable cells (`games`, `zones`, `per_game`) so the website can
show any selection of games ("last match", a custom pick, a patch) by adding counts up. Spot centres from
fewer than 3 casts are snapped to a coarse 5% grid.
"""
from __future__ import annotations

import math
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass

from economy import BONUS_ROUNDS, BONUS_SQL, ECO_MAX, FULL_MIN, LABELS as ROUND_TYPE_LABELS, PISTOL_ROUNDS, ROUND_TYPES
from geometry import MapInfo, load_map

SETUP_WINDOW_S = 15     # a cast within 15 s of the buy phase ending still counts as "setup"
CLUSTER_RADIUS_CM = 350  # casts within ~3.5 m of a spot's centre belong to that spot
HEATMAP_BINS = 40        # heatmap grid is 40 x 40 over the minimap (~3 m per cell on Haven)
TOP_SPOTS = 8

# The Utility tab used to cover only these (agents whose utility is set up in fixed spots). They still come
# first in series_order(), so their spots come out exactly as before now that every agent is covered.
# (Roles from valorant-api.com.)
SENTINELS = ["cypher", "killjoy", "chamber", "vyse", "deadlock", "sage", "veto"]
CONTROLLERS = ["omen", "viper", "brimstone", "astra", "harbor", "clove", "miks"]
BATCH_AGENTS = SENTINELS + CONTROLLERS


# ---------------------------------------------------------------- clustering

class _Sum:
    """A running total that gives exactly what Python's built-in sum() gives for the same floats in the same
    order (CPython 3.12+ sums floats with Neumaier compensation), without re-adding every member each time."""
    __slots__ = ("f", "c")

    def __init__(self, x: float):
        self.f, self.c = 0.0, 0.0
        self.add(x)

    def add(self, x: float) -> float:
        f = self.f
        t = f + x
        self.c += ((f - t) + x) if abs(f) >= abs(x) else ((x - t) + f)
        self.f = t
        if not _COMPENSATED:
            return t
        return t + self.c if (self.c and math.isfinite(self.c)) else t


_COMPENSATED = sys.version_info >= (3, 12)   # before 3.12, sum() of floats was a plain left-to-right sum


def cluster_points(points: list[tuple[float, float]], radius: float) -> list[list[int]]:
    """Simple 'leader' clustering: each point joins the first spot whose centre
    is within `radius`, otherwise it starts a new spot. Then one clean-up pass
    re-assigns every point to its nearest final centre. Returns index lists."""
    centres: list[list[float]] = []
    members: list[list[int]] = []
    sums: list[tuple[_Sum, _Sum]] = []   # running member sums (bit-identical to sum() over the members)
    for i, (x, y) in enumerate(points):
        for c, m, (sx, sy) in zip(centres, members, sums):
            if math.dist(c, (x, y)) < radius:
                m.append(i)
                c[0] = sx.add(x) / len(m)
                c[1] = sy.add(y) / len(m)
                break
        else:
            centres.append([x, y])
            members.append([i])
            sums.append((_Sum(x), _Sum(y)))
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


def area_name(region: str) -> str:
    """"C" -> "the C site area", "Mid" -> "Mid", "Attacker Side" -> "the Attacker Side"."""
    return f"the {region} site area" if region in ("A", "B", "C") else region if region == "Mid" else f"the {region}"


def is_setup(cast: dict) -> bool:
    """Setup = used in the buy phase or the first SETUP_WINDOW_S seconds of the round. The one definition the
    Utility tab shows (Setup card, the read, the dot colors) and the Overview's utility habit uses."""
    secs = cast["secs_after_buy"]
    return bool(cast["in_buy_phase"] or (secs is not None and secs <= SETUP_WINDOW_S))


def timing(setup_pct: float) -> str:
    """\"96% set up in the buy phase or the first 15 s\"; 0% reads as \"all mid-round\"."""
    if setup_pct == 0:
        return "all mid-round"
    window = f"in the buy phase or the first {SETUP_WINDOW_S} s"
    return f"all set up {window}" if setup_pct == 100 else f"{setup_pct:.0f}% set up {window}"


def summarise(casts: list[dict], rounds: int, mp: MapInfo, ability: str, side: str, player: str) -> dict:
    """Turn the casts for one ability on one side into the numbers the UI shows."""
    n = len(casts)
    buy = sum(c["in_buy_phase"] for c in casts)
    setup = sum(is_setup(c) for c in casts)

    pts = [(c["x"], c["y"]) for c in casts]
    # name every cluster after its nearest callout; the second-closest callout tells spots with the same name
    # apart ("C Site, toward C Window"). Clusters that end up with the same name AND the same "toward" are one
    # spot to a coach (two identical rows read as a bug), so they are merged.
    named: dict[tuple[str, str], list[int]] = {}
    for idx in cluster_points(pts, CLUSTER_RADIUS_CM):
        cx = sum(pts[i][0] for i in idx) / len(idx)
        cy = sum(pts[i][1] for i in idx) / len(idx)
        near = mp.callouts_by_distance(cx, cy)
        named.setdefault((near[0]["name"], near[1]["name"]), []).extend(idx)
    spots = []
    for (label, toward), idx in sorted(named.items(), key=lambda kv: -len(kv[1]))[:TOP_SPOTS]:
        idx.sort()
        cx = sum(pts[i][0] for i in idx) / len(idx)
        cy = sum(pts[i][1] for i in idx) / len(idx)
        callout = next(c for c in mp.callouts if c["name"] == label)
        dist = math.dist((cx, cy), (callout["x"], callout["y"]))
        u, v = mp.to_minimap(cx, cy)
        # Licence safety (same rule as zones() in queries/stats.py): a centre built from 1-2 casts is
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
    # the spot named in the read must sit in that part of the map (the overall top spot can be elsewhere)
    top_spot = next((sp for sp in spots if sp["region"] == top_region), None)

    per_round = round(n / rounds, 2) if rounds else 0  # round once so the text and the UI agree
    with_cast = len({(c["game_id"], c["round"]) for c in casts})
    read = (f"On {SIDE_WORD[side]}, {player} uses {per_round:.1f} {ability.replace('-', ' ').title()} a round "
            f"(in {with_cast} of {rounds} {SIDE_WORD[side]} round{'' if rounds == 1 else 's'}), "
            f"{timing(pct(setup, n))}. "
            f"{pct(top_region_n, n):.0f}% are used from {area_name(top_region)}"
            + (f", most often near {top_spot['label']} ({top_spot['pct']:.0f}%)." if top_spot else "."))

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


def per_game_cells(c: Combo, casts: list[dict], mp: MapInfo, round_type: dict, game_key: dict, bonus: set):
    """Per-game aggregates the website can add up for any set of games (the Utility tab's match scope).

    games    [{key, date, event, patch, opponent, score: [us, them], won, rounds: {round type: {side: n}}}], newest first
    zones    [[callout name, region], ...]  (spots for a game selection are grouped by nearest callout, and
             drawn at the callout's own public position, so no cast position is published)
    per_game {game key: {ability: {side: {round type: [casts, buy phase casts, setup casts, rounds with a cast,
             [[heatmap col, row, count], ...], [[zone index, casts, rounds], ...]]}}}}
    Every number in a cell is a count over distinct rounds of one game, so summing cells is exact.
    The round type "bonus" (in games[].rounds and per_game) repeats the team's bonus rounds: skip it for "all".
    """
    games = []
    for m in sorted(c.maps, key=lambda m: m["date"], reverse=True):
        us = next(t for t in m["teams"] if t["id"] == c.team_id)
        them = next((t for t in m["teams"] if t["id"] != c.team_id), {"name": "?", "score": 0})
        rounds: dict[str, Counter] = defaultdict(Counter)
        for n, _w, sides in m["round_log"]:
            if c.team_id in sides:
                rounds[round_type.get((m["game_id"], n), "unknown")][sides[c.team_id]] += 1
                if (m["game_id"], n) in bonus:
                    rounds["bonus"][sides[c.team_id]] += 1
        games.append({"key": game_key[m["game_id"]], "date": m["date"], "event": m["event"], "patch": m.get("patch"),
                      "opponent": them["name"], "score": [us["score"], them["score"]],
                      "won": m["winner"] == c.team_id, "rounds": {rt: dict(v) for rt, v in rounds.items()}})

    zone_idx: dict[str, int] = {}
    zones: list[list[str]] = []
    groups: dict[tuple, list[dict]] = defaultdict(list)
    for x in casts:
        groups[(game_key[x["game_id"]], x["ability"], x["side"], x["round_type"])].append(x)
        if x["bonus"]:
            groups[(game_key[x["game_id"]], x["ability"], x["side"], "bonus")].append(x)
    per_game: dict = {}
    # bonus cells last, so the zone list (and its indices) for the four round types is the same as without them
    for (gk, ability, side, rt), sel in sorted(groups.items(), key=lambda kv: (kv[0][3] == "bonus", kv[0])):
        buy = sum(x["in_buy_phase"] for x in sel)
        setup = sum(is_setup(x) for x in sel)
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
    keep = ("label", "toward", "region", "count", "pct", "rounds", "x", "y")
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


def find_combos(maps: list[dict], teams: set[str] | None, map_filter: str | None,
                agents: list[str] | None) -> list[Combo]:
    """Every (team, map, agent) with at least one valid map that has ability data (agents None = every agent)."""
    combos: dict[tuple, Combo] = {}
    for m in maps:
        if not m["has_supplement"] or (map_filter and m["map"] != map_filter.lower()):
            continue
        for t in m["teams"]:
            if teams and t["id"] not in teams:
                continue
            for p in t["players"]:
                if not p["agent"] or (agents is not None and p["agent"] not in agents):
                    continue
                c = combos.setdefault((t["id"], m["map"], p["agent"]),
                                      Combo(t["id"], t["name"], m["map"], p["agent"], [], {}))
                if not c.maps or c.maps[-1]["game_id"] != m["game_id"]:
                    c.maps.append(m)
                c.team_name = t["name"]  # latest name wins (maps are sorted by date)
                c.players[(m["game_id"], p["id"])] = p["name"]
    return list(combos.values())


# Every ability-supplement row (in file order) with the round clock of its main-feed event. "ctx" = that
# event in a valid map, with its round / side / buy-phase timing (NULL if GRID's feed has no round for it).
SUPPLEMENT_CASTS_SQL = """
    SELECT s.series_id, s.game_id, s.player_id, s.sup_in_grid, s.ability, s.x, s.y, s.quality,
           ctx.game_id, ctx.round_number, ctx.side, ctx.in_buy_phase, ctx.secs_after_buy
    FROM ability_casts s
    LEFT JOIN (SELECT c.* FROM ability_casts c JOIN games g USING (game_id)
               WHERE g.valid AND c.in_buy_phase IS NOT NULL) ctx ON ctx.cast_id = s.sup_event_id
    WHERE s.in_supplement
    ORDER BY s.series_id, s.sup_line
"""


# The same for some series only (one team's matches): both sides of the join stay inside those series (a GRID
# event id belongs to one feed).
SUPPLEMENT_CASTS_SOME_SQL = SUPPLEMENT_CASTS_SQL.replace(
    "WHERE g.valid AND c.in_buy_phase IS NOT NULL", "WHERE g.valid AND c.in_buy_phase IS NOT NULL AND c.series_id IN (SELECT unnest($1))"
).replace("WHERE s.in_supplement", "WHERE s.in_supplement AND s.series_id IN (SELECT unnest($1))")


def collect_casts(con, per_series: dict[str, dict[str, list[str]]],
                  only_these: bool = False) -> tuple[dict[str, list], dict[str, Counter]]:
    """All wanted casts, grouped by combo key, plus {combo key: {reason: count}} for casts we couldn't use.

    `per_series` = {series id: {"game_id|player_id": [combo keys]}}. Casts are appended series by series in
    that order, each series in supplement-file order: the spot clustering depends on the order.
    only_these: read only the series in per_series (faster for one team)."""
    by_series: dict[str, list] = defaultdict(list)
    rows = (con.execute(SUPPLEMENT_CASTS_SOME_SQL, [list(per_series)]) if only_these
            else con.execute(SUPPLEMENT_CASTS_SQL)).fetchall()
    for row in rows:
        by_series[row[0]].append(row)
    out: dict[str, list] = defaultdict(list)
    dropped: dict[str, Counter] = defaultdict(Counter)
    for sid, wanted in per_series.items():
        for (_, gid, pid, in_grid, ability, x, y, quality,
             ctx_game, rnd, side, in_buy, secs) in by_series.get(sid, []):
            keys = wanted.get(f"{gid}|{pid}")
            if not keys:
                continue
            has_ctx = in_grid and ctx_game is not None
            if not has_ctx or x is None:
                reason = ("not_in_grid_feed" if not in_grid       # no round/side info
                          else "no_round_context" if not has_ctx else "no_position")
                for k in keys:
                    dropped[k][reason] += 1
                continue
            row = {"game_id": ctx_game, "round": rnd, "side": side, "player_id": pid,
                   "in_buy_phase": in_buy, "secs_after_buy": secs, "ability": ability,
                   "x": x, "y": y, "quality": quality}
            for k in keys:
                out[k].append(row)
    return out, dropped


# ---------------------------------------------------------------- one combo

def prepare(c: Combo, casts: list[dict], dropped: Counter,
            round_types: dict[tuple[str, int, str], str | None], bonus_rounds: set[tuple[str, int]] = frozenset()) -> dict:
    """The cheap part of one team/map/agent: its usable casts (with player + round type), round counts and the
    index entry. combo_summary() does the expensive part (spots, heatmaps, per-game cells) when it's asked for."""
    # round type of THIS team in every round of these maps (pistol / eco / force / full, see economy.py)
    round_type: dict[tuple[str, int], str] = {}
    for m in c.maps:
        for n, _winner, _sides in m["round_log"]:
            round_type[(m["game_id"], n)] = round_types.get((m["game_id"], n, c.team_id)) or "unknown"
    # casts from a round ingest.py dropped (a remade round GRID never finished) don't count: that round
    # isn't in the round totals either, and it has no round type
    kept = [x for x in casts if (x["game_id"], x["round"]) in round_type]
    if len(kept) < len(casts):
        dropped = Counter(dropped)
        dropped["round_dropped"] += len(casts) - len(kept)
    casts = kept
    bonus = {gr for gr in bonus_rounds if gr in round_type}     # this team's bonus rounds on these maps
    casts = [{**cast, "bonus": (cast["game_id"], cast["round"]) in bonus} for cast in casts]   # (rows are shared)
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
                if (m["game_id"], n) in bonus:
                    rounds_by_type["bonus"][sides[c.team_id]] += 1

    players = Counter(cast["player"] for cast in casts)
    abilities = {ability: {side: n for side in ("defender", "attacker")
                           if (n := sum(1 for x in casts if x["ability"] == ability and x["side"] == side))}
                 for ability in sorted({cast["ability"] for cast in casts})}
    entry = {
        "map": c.map_name, "agent": c.agent, "file": f"{c.key.split('/')[1]}.json",
        "maps": len(c.maps), "rounds": dict(rounds_per_side), "casts": len(casts),
        # maps per patch ("12.07": 3), so the patch filter can hide map + agent combos not played on it
        "patches": dict(sorted(Counter(m.get("patch") or "?" for m in c.maps).items())),
        "players": [p for p, _ in players.most_common()],
        "abilities": abilities,
    }
    return {"combo": c, "casts": casts, "dropped": dropped, "round_type": round_type, "bonus": bonus,
            "rounds_per_side": rounds_per_side,
            "rounds_by_type": rounds_by_type, "players": players, "entry": entry}


def combo_summary(prep: dict, mp: MapInfo) -> tuple[dict, dict]:
    """Summarise one team/map/agent (a prepare() result). Returns (summary, raw cast points for the dots view)."""
    c, casts, dropped, round_type = prep["combo"], prep["casts"], prep["dropped"], prep["round_type"]
    rounds_per_side, rounds_by_type, players = prep["rounds_per_side"], prep["rounds_by_type"], prep["players"]
    main_player = players.most_common(1)[0][0] if players else next(iter(c.players.values()), c.agent)
    game_key = {m["game_id"]: f'{m["series_id"]}_{m["game_number"]}' for m in c.maps}
    games, zones, per_game = per_game_cells(c, casts, mp, round_type, game_key, prep.get("bonus", set()))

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
                [*(round(v, 4) for v in mp.to_minimap(x["x"], x["y"])), int(is_setup(x)), x["round_type"],
                 game_key[x["game_id"]], int(x["bonus"])]
                for x in sel
            ]
    # the same summaries split by the team's round type (only types with at least one cast), plus its bonus rounds
    by_round_type: dict[str, dict] = {}
    for rt in (*ROUND_TYPES, "bonus"):
        for ability in abilities:
            for side in ("defender", "attacker"):
                sel = [x for x in casts if x["ability"] == ability and x["side"] == side
                       and (x["bonus"] if rt == "bonus" else x["round_type"] == rt)]
                if sel:
                    by_round_type.setdefault(rt, {}).setdefault(ability, {})[side] = slim(summarise(
                        sel, rounds_by_type[rt][side], mp, ability, side, main_player))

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
            # {round type: {side: rounds}}; types add up to "rounds" ("unknown" = no buy snapshot); "bonus" is
            # extra (those rounds are also under their own type)
            "rounds_by_type": {rt: dict(v) for rt, v in rounds_by_type.items()},
            "casts_by_type": {**Counter(x["round_type"] for x in casts),
                              **({"bonus": n} if (n := sum(x["bonus"] for x in casts)) else {})},
            "casts_used": len(casts),
            "casts_skipped": dict(dropped),
        },
        "settings": {"setup_window_s": SETUP_WINDOW_S, "cluster_radius_m": CLUSTER_RADIUS_CM / 100,
                     "round_types": {"pistol_rounds": list(PISTOL_ROUNDS), "bonus_rounds": list(BONUS_ROUNDS),
                                     "eco_max": ECO_MAX, "full_min": FULL_MIN,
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
    points = {"format": "[x, y, setup 0/1 (buy phase or first 15 s), round_type, game key, bonus round 0/1] in 0-1 minimap coords",
              "points": local_points}
    return summary, points


# ---------------------------------------------------------------- one team

def series_order(maps: list[dict]) -> dict[str, int]:
    """The fixed order casts are read in: series id -> rank, in the order a run over every team / map / agent
    meets them (combos in find_combos order, each combo's (game, player) pairs in map date order). `maps` =
    db.map_summaries() sorted by date. Sentinel / controller combos come first: that is the order the old
    all-teams batch build used, so their numbers are the same as before; series only other agents reach are
    added after them, and a newly uploaded match simply joins the order where it falls."""
    order: dict[str, int] = {}
    for c in find_combos(maps, None, None, BATCH_AGENTS) + find_combos(maps, None, None, None):
        if not load_map_cached(c.map_name):
            continue
        game_series = {m["game_id"]: m["series_id"] for m in c.maps}
        for gid, _pid in c.players:
            order.setdefault(game_series[gid], len(order))
    return order


_MAPS: dict[str, MapInfo | None] = {}


def load_map_cached(name: str) -> MapInfo | None:
    if name not in _MAPS:
        _MAPS[name] = load_map(name)
    return _MAPS[name]


def team_utility(con, maps: list[dict], order: dict[str, int], team_id: str,
                 agents: list[str] | None = None) -> dict:
    """Every map + agent combo of one team: {"index": {team, entries}, "prepared": {file: prepare() result}}.
    Turn a prepared combo into its summary + points with combo_summary(prep, load_map_cached(map)).
    maps = db.map_summaries() sorted by date; order = series_order(maps)."""
    combos = [c for c in find_combos(maps, {team_id}, None, agents) if load_map_cached(c.map_name)]
    if not combos:
        return {"index": {"team": {"id": team_id, "name": ""}, "entries": []}, "prepared": {}}
    wanted: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for c in combos:
        game_series = {m["game_id"]: m["series_id"] for m in c.maps}
        for (gid, pid) in c.players:
            wanted[game_series[gid]][f"{gid}|{pid}"].append(c.key)
    per_series = {sid: wanted[sid] for sid in sorted(wanted, key=lambda s: order.get(s, len(order)))}
    casts, dropped = collect_casts(con, per_series, only_these=True)
    games = sorted({m["game_id"] for c in combos for m in c.maps})
    # this team's round type per counted round (team_rounds.round_type; None = no buy snapshot)
    round_types = {(g, n, t): rt for g, n, t, rt in con.execute(
        "SELECT game_id, round_number, team_id, round_type FROM team_rounds JOIN rounds USING (game_id, round_number) "
        "WHERE counted AND team_id = $1 AND game_id IN (SELECT unnest($2))", [team_id, games]).fetchall()}

    # this team's bonus rounds (round 3 / 15 after winning pistol + conversion; economy.BONUS_SQL)
    bonus_rounds = set(con.execute(
        f"SELECT game_id, round_number FROM {BONUS_SQL} b WHERE team_id = $1 AND game_id IN (SELECT unnest($2))",
        [team_id, games]).fetchall())

    entries, prepared, name = [], {}, ""
    for c in sorted(combos, key=lambda c: c.key):
        prep = prepare(c, casts[c.key], dropped[c.key], round_types, bonus_rounds)
        entries.append(prep["entry"])
        prepared[prep["entry"]["file"]] = prep
        name = c.team_name
    entries.sort(key=lambda e: (e["map"], -e["maps"], e["agent"]))
    return {"index": {"team": {"id": team_id, "name": name}, "entries": entries}, "prepared": prepared}
