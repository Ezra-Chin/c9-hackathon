"""Recon pipeline, step 4: player stats, first contact zones and weapon habits (Operator, Odin, ...) per team.

Needs pipeline/ingest.py to have run first (it decides which maps and rounds are valid).
Reads every match's events file once more (in parallel) and pulls out, per valid round:
kills (weapon, both positions, assists), damage per player, and which guns each player held when the buy
phase ended. Then it aggregates per team.

Output (committed, aggregates only: counts, rates, coarse 40x40 heatmap bins, zone centres):
    public-data/stats/{teamId}.json
        players    per player: maps, rounds, agents, K/D/A, ADR, ACS (approx.), first kills / deaths,
                   Operator kills and Op buy rate, plus a per-map breakdown
        maps       per map and side: first contact (first kill of the round) won/lost, round win %
                   after winning / losing it, heatmap bins of where it happened, top zones by callout
        weapons    one block per gun in WEAPONS (weapons.operator, weapons.odin, ...), all the same shape:
                   kills by player, side, map, timing; first-blood share; hold rate (held it when the buy phase
                   ended); kill heatmap, plus small count "cubes" (map x player x side x first-kill) so the web
                   page can filter by player / side / "first kills only" and switch the heatmap between shooter
                   and victim spots

Local only (git-ignored, per-event, never committed or deployed):
    web/local-data/weapons/{weapon}/{teamId}.json   every kill with that gun: killer + victim position, agents,
                                                    round, time (the Weapons tab's "Pinpoint" view; `npm run dev` only)

Local cache (git-ignored): pipeline/out/stats/{seriesId}.json, so a re-run only reads new matches.

Run (~3-5 min the first time on all 857 matches, a few seconds after that):
    .venv/bin/python pipeline/build_stats.py
    .venv/bin/python pipeline/build_stats.py --force      # ignore the cache
"""
from __future__ import annotations

import argparse
import json
import os
import statistics
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from common import DEFAULT_GRID, LOCAL, OUT as INGEST_OUT, PUBLIC, read_zst_lines, to_seconds
from geometry import MapInfo, load_maps
from grid_events import kill_weapon, pos_of

CACHE = INGEST_OUT / "stats"           # git-ignored per-series cache
PUBLIC_OUT = PUBLIC / "stats"          # committed aggregates
LOCAL_WEAPONS_OUT = LOCAL / "weapons"  # git-ignored per-kill positions per gun (dev server only)

# Guns on the Weapons tab. The id is GRID's name for it, the same in kill events (weaponKills) and in inventory
# items. To add one (e.g. "outlaw", "marshal", "judge"): add it here and re-run; the web page picks it up.
WEAPONS = ["operator", "odin", "outlaw", "marshal"]
# inventory items we don't keep in the cache (not guns, or always there)
NOT_GUNS = {"melee", "spike", "lightshield", "heavyshield", "regenshield"}

CACHE_VERSION = 3
HEATMAP_BINS = 40
TOP_ZONES = 8
OP_TIMING = [(0, 20, "0-20s"), (20, 40, "20-40s"), (40, 10_000, "40s+")]
KILL_POINTS = {5: 150, 4: 130, 3: 110, 2: 90, 1: 70}   # Riot's combat score per kill by enemies alive

WANTED = ("game-started-round", "round-ended-freezetime", "player-killed-player", "player-damaged-player",
          "game-!started-round", "player-!killed-player", "player-!damaged-player", "series-!started-game")
WANTED_QUOTED = tuple(f'"{t}"' for t in WANTED)


# ---------------------------------------------------------------- one series (worker)

def scan_series(grid: Path, series_id: str, valid_maps: list[dict], maps_ref: dict[str, MapInfo]) -> dict:
    """Per valid map: per round, the kills / damage / Op holders we need for the aggregates."""
    game_ids = {m["game_id"] for m in valid_maps}
    rounds: dict[str, dict[int, dict]] = defaultdict(dict)
    current: dict[str, int] = {}
    path = grid / "val" / f"events_{series_id}_grid.jsonl.zst"
    for line in read_zst_lines(path):
        if not any(k in line for k in WANTED_QUOTED):
            continue
        env = json.loads(line)
        t = to_seconds(env["occurredAt"])
        for ev in env["events"]:
            kind = ev["type"]
            games = (ev.get("seriesState") or {}).get("games") or []
            gid = games[-1]["id"] if games else None
            if gid not in game_ids:
                continue
            if kind == "game-started-round":
                n = ev["target"]["state"]["sequenceNumber"]
                current[gid] = n
                rounds[gid][n] = {"start": t, "buy_end": None, "kills": [], "dmg": Counter(), "inv": {},
                                  "dlog": []}
                continue
            if kind == "game-!started-round":
                n = ((ev.get("target") or {}).get("state") or {}).get("sequenceNumber") or current.get(gid)
                rounds[gid].pop(n, None)
                if rounds[gid]:
                    current[gid] = max(rounds[gid])
                else:
                    current.pop(gid, None)
                continue
            if gid not in current or current[gid] not in rounds[gid]:
                continue
            R = rounds[gid][current[gid]]
            a = ev.get("actor") or {}
            if kind == "round-ended-freezetime":
                R["buy_end"] = t
                if ev.get("includesFullState"):
                    g = next((x for x in games if x.get("id") == gid), games[-1])
                    # every player's guns at the end of the buy phase (there are no "bought" events)
                    R["inv"] = {p["id"]: sorted({i.get("id") for i in ((p.get("inventory") or {}).get("items") or [])
                                                 if i.get("id") and i.get("id") not in NOT_GUNS})
                                for tm in g.get("teams") or [] for p in tm.get("players") or []}
            elif kind == "player-killed-player":
                d = (a.get("stateDelta") or {}).get("round") or {}
                assists = [x.get("playerId") for x in d.get("killAssistsReceivedFromPlayer") or [] if x.get("playerId")]
                R["kills"].append({"t": t, "k": a["id"], "v": ev["target"]["id"], "w": kill_weapon(ev),
                                   "kpos": pos_of(a), "vpos": pos_of(ev["target"]), "as": assists})
            elif kind == "player-!killed-player":
                for i in range(len(R["kills"]) - 1, -1, -1):
                    if R["kills"][i]["k"] == a.get("id"):
                        del R["kills"][i]
                        break
            elif kind == "player-damaged-player":
                g = (a.get("stateDelta") or {}).get("game") or {}
                amt = int(g.get("damageDealt") or 0)
                srcs = g.get("damageDealtSources") or []
                R["dlog"].append((t, a["id"], ev["target"]["id"], amt, srcs[0]["source"]["name"] if srcs else None))
            elif kind == "player-!damaged-player":
                for i in range(len(R["dlog"]) - 1, -1, -1):
                    if R["dlog"][i][1] == a.get("id"):
                        del R["dlog"][i]
                        break

    out_maps = []
    for m in valid_maps:
        gid = m["game_id"]
        mp = maps_ref.get(m["map"])
        team_of = {p["id"]: t["id"] for t in m["teams"] for p in t["players"]}
        log = {n: (w, sides) for n, w, sides in m["round_log"]}
        out_rounds = []
        for n in sorted(log):
            R = rounds.get(gid, {}).get(n)
            if R is None:
                continue
            winner, sides = log[n]
            t0 = R["buy_end"] or R["start"]
            dmg = Counter()
            for _, att, vic, amt, _src in R["dlog"]:
                if team_of.get(att) and team_of.get(vic) and team_of[att] != team_of[vic]:
                    dmg[att] += amt
            kills = []
            for k in sorted(R["kills"], key=lambda k: k["t"]):
                if team_of.get(k["k"]) is None or team_of.get(k["v"]) is None:
                    continue
                w = k["w"]
                if not w:  # fall back to the killer's last damage source on the victim
                    prev = [d for d in R["dlog"] if d[1] == k["k"] and d[2] == k["v"] and d[0] <= k["t"] + 0.05]
                    w = prev[-1][4] if prev else None
                uvk = mp.uv(k["kpos"]["x"], k["kpos"]["y"]) if mp and k["kpos"] else None
                uvv = mp.uv(k["vpos"]["x"], k["vpos"]["y"]) if mp and k["vpos"] else None
                kills.append({
                    "t": round(k["t"] - t0, 1), "k": k["k"], "v": k["v"], "w": w, "as": k["as"],
                    "team_kill": team_of[k["k"]] == team_of[k["v"]],
                    "kxy": [round(uvk[0], 4), round(uvk[1], 4)] if uvk else None,
                    "vxy": [round(uvv[0], 4), round(uvv[1], 4)] if uvv else None,
                    "kat": mp.callout(k["kpos"]["x"], k["kpos"]["y"]) if mp and k["kpos"] else "",
                    "vat": mp.callout(k["vpos"]["x"], k["vpos"]["y"]) if mp and k["vpos"] else "",
                })
            out_rounds.append({"n": n, "winner": winner, "sides": sides, "kills": kills, "dmg": dict(dmg),
                               "inv": {p: items for p, items in R["inv"].items() if p in team_of and items}})
        out_maps.append({"game_id": gid, "rounds": out_rounds})
    return {"cache_version": CACHE_VERSION, "maps": out_maps}


def _work(args):
    grid, sid, valid_maps = args
    try:
        res = scan_series(Path(grid), sid, valid_maps, load_maps())
    except Exception as exc:  # one broken file must not stop the rest
        return sid, None, f"{type(exc).__name__}: {exc}"
    (CACHE / f"{sid}.json").write_text(json.dumps(res, separators=(",", ":")))
    return sid, res, None


# ---------------------------------------------------------------- aggregation helpers

def pct(a: int, b: int) -> float | None:
    return round(100 * a / b, 1) if b else None


def per(a: float, b: int, nd: int = 2) -> float | None:
    return round(a / b, nd) if b else None


def bins(points: list[list[float]]) -> dict:
    c = Counter()
    for x, y in points:
        if 0 <= x < 1 and 0 <= y < 1:
            c[(int(x * HEATMAP_BINS), int(y * HEATMAP_BINS))] += 1
    return {"bins": HEATMAP_BINS, "cells": [[i, j, n] for (i, j), n in sorted(c.items())]}


def timing_idx(t: float) -> int:
    return next((i for i, (_, hi, _) in enumerate(OP_TIMING) if t < hi), len(OP_TIMING) - 1)


def zones(items: list[tuple[str, list[float], bool]], total: int) -> list[dict]:
    """Group events by nearest callout: count, share, won (of first contacts there), zone centre."""
    by = defaultdict(list)
    for at, xy, won in items:
        if at and xy:
            by[at].append((xy, won))
    out = []
    for at, xs in by.items():
        won = sum(1 for _, w in xs if w)
        # Licence safety: a centre built from 1-2 events is basically a raw position, so
        # snap those to a coarse 5% grid; bigger zones get a 1% grid (about a metre).
        step = 0.05 if len(xs) < 3 else 0.01
        snap = lambda v: round(round(v / step) * step, 4)  # noqa: E731
        out.append({"zone": at, "count": len(xs), "pct": pct(len(xs), total), "won": won,
                    "won_pct": pct(won, len(xs)),
                    "x": snap(statistics.fmean(p[0][0] for p in xs)),
                    "y": snap(statistics.fmean(p[0][1] for p in xs))})
    return sorted(out, key=lambda z: -z["count"])[:TOP_ZONES]


def weapon_cube(wd: dict) -> dict:
    """Count cubes for one gun (the page's player / side / first-kills filters; summable, so per-patch slices
    use the same layout). Aggregates only: counts per group, heatmap cells on the same coarse 40x40 grid,
    callout names (no positions, rounds or matches)."""
    K = wd["kills"]
    return {
        # [map, player, side, first kill 0/1, timing bucket index, kills]
        "kills": [[*key, n] for key, n in sorted(Counter(
            (k["map"], k["p"], k["side"], int(k["fb"]), timing_idx(k["t"])) for k in K).items())],
        # [map, player, side, first kill 0/1, callout where the shooter stood, kills]
        "spots": [[*key, n] for key, n in sorted(Counter(
            (k["map"], k["p"], k["side"], int(k["fb"]), k["at"]) for k in K if k["at"]).items())],
        # map -> [player, side, first kill 0/1, 0 = shooter spot | 1 = victim spot, col, row, kills]
        "heat": {mk: [[*key, n] for key, n in sorted(Counter(
            (k["p"], k["side"], int(k["fb"]), w, int(xy[0] * HEATMAP_BINS), int(xy[1] * HEATMAP_BINS))
            for k in K if k["map"] == mk for w, xy in ((0, k["xy"]), (1, k["vxy"]))
            if xy and 0 <= xy[0] < 1 and 0 <= xy[1] < 1).items())] for mk in sorted({k["map"] for k in K})},
        # [map, player ("" = whole team), side, rounds played, rounds with this gun held after the buy phase]
        "held": [[mk, pid, side, n, o] for (mk, pid, side), (n, o) in sorted(wd["held"].items())],
    }


def weapon_block(wd: dict, P: dict[str, dict], name_of: dict[str, str]) -> tuple[dict, list[dict]]:
    """One gun's aggregates (public) + its per-kill list (local only). Same shape for every gun in WEAPONS.

    wd = the per-gun accumulator from build_team: kills, rounds / held_rounds per side (+ "map:{mk}"),
    rounds per map, held rounds per player, held cube cells.
    """
    K = wd["kills"]
    by_player = Counter(k["p"] for k in K)
    held_of = lambda pid: wd["p_held"][pid]  # noqa: E731
    w_maps = {}
    for mk in sorted({k["map"] for k in K} | {k[4:] for k in wd["held_rounds"] if k.startswith("map:")}):
        mkills = [k for k in K if k["map"] == mk]
        w_maps[mk] = {
            "kills": len(mkills), "rounds": wd["maps"][mk], "held_rounds": wd["held_rounds"][f"map:{mk}"],
            "held_pct": pct(wd["held_rounds"][f"map:{mk}"], wd["maps"][mk]),
            "by_side": dict(Counter(k["side"] for k in mkills)),
            "heatmap": bins([k["xy"] for k in mkills if k["xy"]]),
            "spots": zones([(k["at"], k["xy"], k["fb"]) for k in mkills], len(mkills)),
        }
    block = {
        "kills": len(K),
        "first_bloods": sum(1 for k in K if k["fb"]),
        "rounds": dict(wd["rounds"]),
        "held_rounds": {s: wd["held_rounds"][s] for s in ("attacker", "defender")},
        "held_pct": {s: pct(wd["held_rounds"][s], wd["rounds"][s]) for s in ("attacker", "defender")},
        "by_side": {s: sum(1 for k in K if k["side"] == s) for s in ("attacker", "defender")},
        "timing": [{"label": lab, "kills": sum(1 for k in K if lo <= k["t"] < hi)} for lo, hi, lab in OP_TIMING],
        "players": [{
            "id": pid, "name": name_of.get(pid, "?"), "kills": n,
            "agents": dict(Counter(k["agent"] for k in K if k["p"] == pid)),
            "first_bloods": sum(1 for k in K if k["p"] == pid and k["fb"]),
            "by_side": {s: sum(1 for k in K if k["p"] == pid and k["side"] == s) for s in ("attacker", "defender")},
            "held_rounds": held_of(pid), "rounds": P[pid]["rounds"],
            "held_pct": pct(held_of(pid), P[pid]["rounds"]),
        } for pid, n in by_player.most_common()],
        "maps": w_maps,
        # Count cubes for the page's filters (player / side / first kills only); see weapon_cube().
        "cube": weapon_cube(wd),
    }
    # players who held the gun a lot but never got a kill with it still matter
    for e in P.values():
        if held_of(e["id"]) >= 5 and e["id"] not in by_player:
            block["players"].append({"id": e["id"], "name": e["name"], "kills": 0, "agents": {}, "first_bloods": 0,
                                     "by_side": {"attacker": 0, "defender": 0}, "held_rounds": held_of(e["id"]),
                                     "rounds": e["rounds"], "held_pct": pct(held_of(e["id"]), e["rounds"])})

    local_kills = [{
        "map": k["map"], "p": k["p"], "name": name_of.get(k["p"], "?"), "agent": k["agent"],
        "v": k["v"], "vname": k["vname"], "vagent": k["vagent"], "side": k["side"], "fb": k["fb"],
        "round": k["round"], "t": k["t"], "kxy": k["xy"], "vxy": k["vxy"], "kat": k["at"], "vat": k["vat"],
        "series": k["series"], "game": k["game"], "date": k["date"], "patch": k["patch"], "opp": k["opp"],
    } for k in K]
    return block, local_kills


# ---------------------------------------------------------------- one team

def accumulate(team_id: str, maps: list[dict], scans: dict[str, dict]) -> dict:
    """Raw per-team counters (players, first contact, every gun in WEAPONS) over the given maps. build_team() turns them
    into the public summary; patch_slice() into summable per-patch counts."""
    maps = sorted(maps, key=lambda m: m["date"])

    P: dict[str, dict] = {}
    def player(pid, name):
        e = P.setdefault(pid, {"id": pid, "name": name, "maps": 0, "rounds": 0, "agents": Counter(),
                               "k": 0, "d": 0, "a": 0, "dmg": 0, "cs": 0, "fk": 0, "fd": 0,
                               "op_kills": 0, "op_rounds": 0, "by_map": {}})
        e["name"] = name
        return e

    fc = defaultdict(lambda: defaultdict(lambda: {"rounds": 0, "contacts": 0, "fk": 0, "fd": 0,
                                                  "won_after_fk": 0, "won_after_fd": 0, "times": [],
                                                  "fk_xy": [], "fd_xy": [], "zone_items": []}))
    # per gun in WEAPONS: its kills + who held it after the buy phase (rounds / held rounds per map x player x side)
    W = {w: {"kills": [], "rounds": Counter(), "held_rounds": Counter(), "maps": Counter(), "p_held": Counter(),
             "held": defaultdict(lambda: [0, 0])} for w in WEAPONS}
    rounds_by_map = Counter()
    maps_by_map = Counter()
    scanned_maps = 0

    for m in maps:
        scan = scans.get(m["game_id"])
        mine = next(t for t in m["teams"] if t["id"] == team_id)
        ours = {p["id"] for p in mine["players"]}
        agent_of = {p["id"]: p["agent"] for p in mine["players"]}
        foe = next((t for t in m["teams"] if t["id"] != team_id), {"name": "?", "players": []})
        foe_of = {p["id"]: p for p in foe["players"]}
        mk = m["map"]
        maps_by_map[mk] += 1
        if not scan:
            continue
        scanned_maps += 1
        n_rounds = len(scan["rounds"])
        rounds_by_map[mk] += n_rounds
        for p in mine["players"]:
            e = player(p["id"], p["name"])
            e["maps"] += 1
            e["rounds"] += n_rounds
            e["agents"][p["agent"]] += 1
            bm = e["by_map"].setdefault(mk, {"map": mk, "maps": 0, "rounds": 0, "k": 0, "d": 0, "a": 0,
                                             "dmg": 0, "fk": 0, "fd": 0, "agents": Counter()})
            bm["maps"] += 1
            bm["rounds"] += n_rounds
            bm["agents"][p["agent"]] += 1

        for r in scan["rounds"]:
            side = r["sides"].get(team_id)
            won = r["winner"] == team_id
            kills = [k for k in r["kills"] if not k["team_kill"]]
            alive = {"us": 5, "them": 5}
            round_k = Counter()
            for i, k in enumerate(kills):
                if k["k"] in ours:
                    e = P[k["k"]]
                    e["k"] += 1
                    e["by_map"][mk]["k"] += 1
                    e["cs"] += KILL_POINTS.get(alive["them"], 70)
                    round_k[k["k"]] += 1
                    if i == 0:
                        e["fk"] += 1
                        e["by_map"][mk]["fk"] += 1
                    if k["w"] == "operator":
                        e["op_kills"] += 1
                    if k["w"] in W:
                        v = foe_of.get(k["v"], {})
                        W[k["w"]]["kills"].append({"p": k["k"], "side": side, "map": mk, "t": k["t"], "fb": i == 0,
                                            "xy": k["kxy"], "at": k["kat"], "agent": agent_of.get(k["k"]),
                                            "vxy": k["vxy"], "vat": k["vat"], "v": k["v"],
                                            "vname": v.get("name", "?"), "vagent": v.get("agent"),
                                            "round": r["n"], "series": m["series_id"],
                                            "game": m.get("game_number"), "date": m["date"],
                                            "patch": m.get("patch"), "opp": foe.get("name", "?")})
                    alive["them"] -= 1
                elif k["v"] in ours:
                    alive["us"] -= 1
                if k["v"] in ours:
                    e = P[k["v"]]
                    e["d"] += 1
                    e["by_map"][mk]["d"] += 1
                    if i == 0:
                        e["fd"] += 1
                        e["by_map"][mk]["fd"] += 1
                for a in set(k["as"]):
                    if a in ours and k["k"] in ours:
                        P[a]["a"] += 1
                        P[a]["by_map"][mk]["a"] += 1
                        P[a]["cs"] += 25
            for pid, n in round_k.items():
                P[pid]["cs"] += 50 * (n - 1)           # multi-kill bonus
            for pid, amt in r["dmg"].items():
                if pid in ours:
                    P[pid]["dmg"] += amt
                    P[pid]["by_map"][mk]["dmg"] += amt
                    P[pid]["cs"] += amt
            # guns held at the end of the buy phase
            inv = r.get("inv") or {}
            for pid in ours:
                if "operator" in inv.get(pid, ()):
                    P[pid]["op_rounds"] += 1
            for w, wd in W.items():
                holders = {pid for pid in ours if w in inv.get(pid, ())}
                # rounds / held rounds per map x player x side ("" = the team), for the filtered hold rates
                for pid in ours:
                    wd["held"][(mk, pid, side)][0] += 1
                    wd["held"][(mk, pid, side)][1] += pid in holders
                    wd["p_held"][pid] += pid in holders
                wd["held"][(mk, "", side)][0] += 1
                wd["held"][(mk, "", side)][1] += bool(holders)
                wd["rounds"][side] += 1
                wd["maps"][mk] += 1
                if holders:
                    wd["held_rounds"][side] += 1
                    wd["held_rounds"][f"map:{mk}"] += 1

            # first contact = first kill of the round
            for key in (side, "all"):
                f = fc[mk][key]
                f["rounds"] += 1
                if not kills:
                    continue
                first = kills[0]
                f["contacts"] += 1
                f["times"].append(first["t"])
                if first["k"] in ours:
                    f["fk"] += 1
                    f["won_after_fk"] += won
                    if first["kxy"]:
                        f["fk_xy"].append(first["kxy"])
                    f["zone_items"].append((first["kat"], first["kxy"], True))
                else:
                    f["fd"] += 1
                    f["won_after_fd"] += won
                    if first["vxy"]:
                        f["fd_xy"].append(first["vxy"])
                    f["zone_items"].append((first["vat"], first["vxy"], False))

    return {"P": P, "fc": fc, "W": W, "rounds_by_map": rounds_by_map, "maps_by_map": maps_by_map,
            "scanned_maps": scanned_maps, "maps": len(maps)}


def build_team(team_id: str, maps: list[dict], scans: dict[str, dict]) -> dict:
    """maps = ingest summaries this team played; scans = game_id -> scanned rounds."""
    maps = sorted(maps, key=lambda m: m["date"])
    latest_players = {p["id"] for t in maps[-1]["teams"] if t["id"] == team_id for p in t["players"]}
    acc = accumulate(team_id, maps, scans)
    P, fc, W = acc["P"], acc["fc"], acc["W"]
    rounds_by_map, maps_by_map, scanned_maps = acc["rounds_by_map"], acc["maps_by_map"], acc["scanned_maps"]
    by_patch = defaultdict(list)
    for m in maps:
        by_patch[m.get("patch") or "?"].append(m)

    # ---- players
    players = []
    for e in P.values():
        players.append({
            "id": e["id"], "name": e["name"], "current": e["id"] in latest_players,
            "maps": e["maps"], "rounds": e["rounds"],
            "agents": [{"agent": a, "maps": n} for a, n in e["agents"].most_common()],
            "k": e["k"], "d": e["d"], "a": e["a"], "kd": per(e["k"], e["d"]),
            "kpr": per(e["k"], e["rounds"]), "dpr": per(e["d"], e["rounds"]), "apr": per(e["a"], e["rounds"]),
            "adr": per(e["dmg"], e["rounds"], 1), "acs": per(e["cs"], e["rounds"], 0),
            "fk": e["fk"], "fd": e["fd"], "fk_fd": e["fk"] - e["fd"],
            "op_kills": e["op_kills"], "op_rounds": e["op_rounds"], "op_buy_pct": pct(e["op_rounds"], e["rounds"]),
            "by_map": sorted([{**b, "agents": [{"agent": a, "maps": n} for a, n in b["agents"].most_common()],
                               "kpr": per(b["k"], b["rounds"]), "dpr": per(b["d"], b["rounds"]),
                               "apr": per(b["a"], b["rounds"]), "adr": per(b["dmg"], b["rounds"], 1)}
                              for b in e["by_map"].values()], key=lambda b: -b["maps"]),
        })
    players.sort(key=lambda p: (not p["current"], -p["maps"]))

    # ---- first contact per map
    maps_out = {}
    for mk, sides in fc.items():
        out = {"maps": maps_by_map[mk], "rounds": rounds_by_map[mk]}
        for key, f in sides.items():
            out[key] = {
                "rounds": f["rounds"], "contacts": f["contacts"], "fk": f["fk"], "fd": f["fd"],
                "fk_pct": pct(f["fk"], f["contacts"]),
                "won_after_fk": f["won_after_fk"], "won_after_fk_pct": pct(f["won_after_fk"], f["fk"]),
                "won_after_fd": f["won_after_fd"], "won_after_fd_pct": pct(f["won_after_fd"], f["fd"]),
                "median_time": round(statistics.median(f["times"]), 1) if f["times"] else None,
                "fk_heatmap": bins(f["fk_xy"]), "fd_heatmap": bins(f["fd_xy"]),
                "zones": zones(f["zone_items"], f["contacts"]),
                # separate lists (own centres) for the "where they win it" / "where they lose it" maps
                "fk_zones": zones([z for z in f["zone_items"] if z[2]], f["fk"]),
                "fd_zones": zones([(a, xy, True) for a, xy, w in f["zone_items"] if not w], f["fd"]),
            }
        maps_out[mk] = out

    # ---- weapons (one block per gun, same shape)
    name_of = {e["id"]: e["name"] for e in P.values()}
    weapons, local = {}, {}
    for w, wd in W.items():
        weapons[w], local[w] = weapon_block(wd, P, name_of)

    return {
        "_local_weapons": local,
        "team": {"id": team_id},
        "sample": {"maps": len(maps), "maps_with_events": scanned_maps, "rounds": sum(rounds_by_map.values())},
        "players": players, "maps": maps_out, "weapons": weapons,
        # summable counts per patch ("12.07") behind every number above, for the website's patch filter;
        # see patch_slice(). Adding every patch's slice gives exactly the numbers above.
        "by_patch": {p: patch_slice(accumulate(team_id, ms, scans))
                     for p, ms in sorted(by_patch.items(), key=lambda kv: patch_sort(kv[0]))},
        "settings": {"heatmap_bins": HEATMAP_BINS, "op_timing": [lab for *_, lab in OP_TIMING]},
        "notes": {
            "acs": "ACS is our estimate: damage + 150/130/110/90/70 per kill (by enemies alive) + 50 per extra "
                   "kill in a round + 25 per assist, per round. Riot's exact formula isn't public.",
            "first_contact": "First contact = the round's first kill. Positions are where this team's player was "
                             "(the killer if they won it, the victim if they lost it).",
            "op_buy": "Op buy rate = rounds where the player held an Operator when the buy phase ended.",
            "held": "Hold rate = rounds where the player (or anyone on the team) held that gun when the buy phase "
                    "ended (inventory snapshot; there are no \"bought\" events).",
        },
    }


# ---------------------------------------------------------------- per-patch slices

def patch_sort(p: str) -> tuple:
    try:
        return tuple(int(x) for x in p.split("."))
    except ValueError:
        return (10_000,)


def cells(points: list[list[float]]) -> list[list[int]]:
    """Sparse 40x40 heatmap cells [[col, row, n], ...] (same grid as bins())."""
    return bins(points)["cells"]


def zone_rows(items: list[tuple[str, list[float], bool]]) -> list[list]:
    """First contact per nearest callout, split into first kills and first deaths, each with its own centre:
    [[zone, first kills, x, y, first deaths, x, y], ...]. Centres follow the zones() licence rule (from fewer
    than 3 events: snapped to a coarse 5% grid, else 1%); the website weights them by count when it adds
    patches up (zone positions are only drawn as numbered markers)."""
    by = defaultdict(lambda: ([], []))
    for at, xy, won in items:
        if at and xy:
            by[at][0 if won else 1].append(xy)

    def centre(xs):
        if not xs:
            return [0, 0, 0]
        step = 0.05 if len(xs) < 3 else 0.01
        snap = lambda v: round(round(v / step) * step, 4)  # noqa: E731
        return [len(xs), snap(statistics.fmean(p[0] for p in xs)), snap(statistics.fmean(p[1] for p in xs))]
    return [[at, *centre(fk), *centre(fd)] for at, (fk, fd) in sorted(by.items())]


def patch_slice(acc: dict) -> dict:
    """Summable counts for one patch (keys kept short; the files are per team x patch).

    maps, maps_with_events, rounds
    players  {id: {name, maps, rounds, agents: {agent: maps}, k, d, a, dmg, cs (combat score points), fk, fd,
              op_kills, op_rounds, by_map: {map: {maps, rounds, k, d, a, dmg, fk, fd, agents}}}}
    fc       first contact {map: {maps, rounds, attacker|defender: {rounds, contacts, fk, fd, wfk, wfd,
              t: [[tenths of a second, n], ...] (first-kill time histogram; times are kept to 0.1 s,
              so the website's median is exact),
              fkh / fdh: heatmap cells, z: zone_rows()}}}  ("Both sides" = attacker + defender)
    w        per gun in WEAPONS: {gun: {cube (same layout as weapons[gun].cube), agents {player: {agent: kills}}}};
             a player's held rounds for a gun = the sum of their cube.held rows
    """
    P, fc, W = acc["P"], acc["fc"], acc["W"]
    players = {}
    for e in P.values():
        players[e["id"]] = {
            **{k: e[k] for k in ("name", "maps", "rounds", "k", "d", "a", "dmg", "cs", "fk", "fd", "op_kills", "op_rounds")},
            "agents": dict(e["agents"]),
            "by_map": {mk: {**{k: b[k] for k in ("maps", "rounds", "k", "d", "a", "dmg", "fk", "fd")},
                            "agents": dict(b["agents"])} for mk, b in e["by_map"].items()},
        }
    fc_out = {}
    for mk, sides in fc.items():
        out = {"maps": acc["maps_by_map"][mk], "rounds": acc["rounds_by_map"][mk]}
        for side, f in sides.items():
            if side == "all":
                continue
            t = Counter(int(round(x * 10)) for x in f["times"])
            out[side] = {"rounds": f["rounds"], "contacts": f["contacts"], "fk": f["fk"], "fd": f["fd"],
                         "wfk": f["won_after_fk"], "wfd": f["won_after_fd"], "t": sorted([k, n] for k, n in t.items()),
                         "fkh": cells(f["fk_xy"]), "fdh": cells(f["fd_xy"]), "z": zone_rows(f["zone_items"])}
        fc_out[mk] = out
    w_out = {}
    for w, wd in W.items():
        agents = defaultdict(Counter)
        for k in wd["kills"]:
            agents[k["p"]][k["agent"]] += 1
        w_out[w] = {"cube": weapon_cube(wd), "agents": {p: dict(c) for p, c in agents.items()}}
    return {"maps": acc["maps"], "maps_with_events": acc["scanned_maps"], "rounds": sum(acc["rounds_by_map"].values()),
            "players": players, "fc": fc_out, "w": w_out}


# ---------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--grid", default=str(DEFAULT_GRID))
    ap.add_argument("--force", action="store_true", help="ignore the per-series cache")
    ap.add_argument("--workers", type=int)
    ap.add_argument("--teams", nargs="*", help="only write these teams (still reads every match)")
    args = ap.parse_args()
    grid = Path(args.grid)
    CACHE.mkdir(parents=True, exist_ok=True)

    all_maps = json.loads((INGEST_OUT / "maps.json").read_text())
    by_series = defaultdict(list)
    for m in all_maps:
        by_series[m["series_id"]].append(m)

    scans: dict[str, dict] = {}
    todo = []
    for sid, ms in by_series.items():
        cached = CACHE / f"{sid}.json"
        src = grid / "val" / f"events_{sid}_grid.jsonl.zst"
        if not args.force and cached.exists() and cached.stat().st_mtime > src.stat().st_mtime:
            data = json.loads(cached.read_text())
            if data.get("cache_version") == CACHE_VERSION and {x["game_id"] for x in data["maps"]} == {m["game_id"] for m in ms}:
                for x in data["maps"]:
                    scans[x["game_id"]] = x
                continue
        todo.append((str(grid), sid, ms))

    print(f"{len(by_series)} matches with valid maps, {len(by_series) - len(todo)} cached, {len(todo)} to read")
    t0 = time.time()
    errors = {}
    with ProcessPoolExecutor(max_workers=args.workers or max(1, (os.cpu_count() or 2) - 2)) as pool:
        for i, (sid, res, err) in enumerate(pool.map(_work, todo, chunksize=1), 1):
            if err:
                errors[sid] = err
            else:
                for x in res["maps"]:
                    scans[x["game_id"]] = x
            if i % 100 == 0 or i == len(todo):
                print(f"  {i}/{len(todo)} read ({time.time() - t0:.0f} s)")
    if errors:
        print("errors:", errors)

    by_team = defaultdict(list)
    for m in all_maps:
        for t in m["teams"]:
            by_team[t["id"]].append(m)
    PUBLIC_OUT.mkdir(parents=True, exist_ok=True)
    if not args.teams:
        for old in [*PUBLIC_OUT.glob("*.json"), *LOCAL_WEAPONS_OUT.glob("*/*.json")]:
            old.unlink()
    for tid, ms in by_team.items():
        if args.teams and tid not in args.teams:
            continue
        team = build_team(tid, ms, scans)
        local = team.pop("_local_weapons")
        (PUBLIC_OUT / f"{tid}.json").write_text(json.dumps(team, separators=(",", ":")))
        # per-kill positions are raw GRID data: git-ignored folder, served by the dev server only
        for w, kills in local.items():
            (LOCAL_WEAPONS_OUT / w).mkdir(parents=True, exist_ok=True)
            (LOCAL_WEAPONS_OUT / w / f"{tid}.json").write_text(
                json.dumps({"team": tid, "weapon": w, "kills": kills}, separators=(",", ":")))
    print(f"wrote {len(by_team) if not args.teams else len(args.teams)} team stat files to {PUBLIC_OUT} (aggregates, safe to commit)")
    print(f"wrote per-kill positions per gun to {LOCAL_WEAPONS_OUT} (git-ignored, local only)")

    for tid in ("79", "3429"):
        f = PUBLIC_OUT / f"{tid}.json"
        if not f.exists():
            continue
        s = json.loads(f.read_text())
        print(f"  team {tid}: {s['sample']['maps']} maps ({s['sample']['maps_with_events']} scanned), "
              f"{s['sample']['rounds']} rounds")
        for w, o in s["weapons"].items():
            print(f"    {w}: {o['kills']} kills ({o['first_bloods']} first bloods) "
                  f"by {[(p['name'], p['kills']) for p in o['players'][:3]]} | held {o['held_pct']}")
        for p in s["players"][:6]:
            print(f"    {p['name']:12s} {p['maps']:3d} maps K/D/A {p['k']}/{p['d']}/{p['a']} ADR {p['adr']} "
                  f"ACS {p['acs']} FK {p['fk']} FD {p['fd']} op {p['op_kills']} ({p['op_buy_pct']}%)")
        for mk, v in list(s["maps"].items())[:3]:
            a = v.get("all", {})
            print(f"    {mk}: {v['maps']} maps, first contacts {a.get('fk')}-{a.get('fd')} ({a.get('fk_pct')}%), "
                  f"won after FK {a.get('won_after_fk_pct')}%, after FD {a.get('won_after_fd_pct')}%")


if __name__ == "__main__":
    main()
