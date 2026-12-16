"""Recon pipeline: Match Viewer data (one game, round by round).

For every map (GRID "game") of a match (GRID "series") this writes one JSON file
with, per round: every ability cast (where the caster stood + aim), every kill,
the first contact (first kill + who was involved just before it), spike
spike plant/defuse/explosion, the round result, and each team's round type (pistol / eco /
force / full buy, from the end-of-buy money snapshot; see pipeline/economy.py).

Examples:
    # every Cloud9 (79) and Cloud9 GC (3429) match (the default)
    .venv/bin/python pipeline/build_match.py
    # just one or more matches
    .venv/bin/python pipeline/build_match.py 2972883 2972913
    # every match of some other team
    .venv/bin/python pipeline/build_match.py --team 52324
    # every match in the data, in parallel (~7 min on 14 cores, ~300 MB)
    .venv/bin/python pipeline/build_match.py --all

Data licence: this is per-event match data (an "extracted copy" of the GRID
data), so it is ONLY written to web/local-data/match/, which is git-ignored and
only served by `npm run dev`. It must never be committed or put in public-data/.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import math
import os
import re
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

import zstandard

from economy import classify_rounds, team_buys

REPO = Path(__file__).resolve().parent.parent
DEFAULT_GRID = REPO.parent / "grid-data"                       # sibling folder, never committed
REF = REPO / "pipeline" / "ref"                                # public valorant-api.com data
LOCAL_OUT = REPO / "web" / "local-data" / "match"              # git-ignored, dev-server only

DEFAULT_TEAMS = ["3429", "79"]   # Cloud9 GC, Cloud9
INVOLVED_WINDOW_S = 5            # "who was involved" = did something in the 5 s before first blood
UTILITY_WINDOW_S = 10            # "utility before first contact" = casts in the 10 s before it
AIM_PROBE_CM = 1200              # "looking toward" = nearest callout ~12 m along the aim


# ---------------------------------------------------------------- small helpers

def read_zst_jsonl(path: Path):
    with open(path, "rb") as fh:
        reader = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf-8")
        for line in reader:
            if line.strip():
                yield json.loads(line)


def read_csv(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def to_seconds(iso: str) -> float:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower().replace("'", "")).strip("-")


# GRID ability ids that don't match a valorant-api.com ability name
EXTRA_ABILITY_NAMES = {
    "hunter's-fury": "Hunter's Fury", "viper's-pit": "Viper's Pit", "nebula-dissipate": "Nebula / Dissipate",
    "stars": "Astral Form (Stars)", "light-speed": "Light Speed", "cascade": "Cascade",
}


def r4(v: float) -> float:
    return round(v, 4)


# ---------------------------------------------------------------- map + agent reference data

class MapInfo:
    def __init__(self, m: dict):
        self.name = m["displayName"]
        self.image = m["displayIcon"]
        self.xm, self.ym = m["xMultiplier"], m["yMultiplier"]
        self.xa, self.ya = m["xScalarToAdd"], m["yScalarToAdd"]
        self.callouts = [{"name": f'{c["superRegionName"]} {c["regionName"]}', "region": c["superRegionName"],
                          "x": c["location"]["x"], "y": c["location"]["y"]} for c in (m.get("callouts") or [])]

    def uv(self, gx: float, gy: float) -> tuple[float, float]:
        """Game position (cm) -> 0-1 minimap fractions. valorant-api swaps the axes."""
        return gy * self.xm + self.xa, gx * self.ym + self.ya

    def callout(self, gx: float, gy: float) -> str:
        if not self.callouts:
            return ""
        return min(self.callouts, key=lambda c: (c["x"] - gx) ** 2 + (c["y"] - gy) ** 2)["name"]


def load_maps() -> dict[str, MapInfo]:
    data = json.loads((REF / "valorant-api-maps.json").read_text())["data"]
    return {m["displayName"].lower(): MapInfo(m) for m in data if m.get("xMultiplier")}


def load_agent_names() -> tuple[dict[str, str], dict[str, str]]:
    """(agent id -> display name, ability id -> display name) from valorant-api.com."""
    data = json.loads((REF / "valorant-api-agents.json").read_text())["data"]
    agents, abilities = {}, {}
    for a in data:
        if not a.get("isPlayableCharacter"):
            continue
        agents[a["displayName"].lower()] = a["displayName"]
        for ab in a.get("abilities") or []:
            name = ab["displayName"]
            abilities[slug(name)] = name.title() if name.isupper() else name
    abilities.update(EXTRA_ABILITY_NAMES)
    return agents, abilities


# ---------------------------------------------------------------- supplement positions

def standing(cast: dict) -> tuple[dict | None, dict | None]:
    """(position, view) of the caster, following the supplement README's quality rules."""
    q = cast.get("quality")
    if q == "missing_both":
        return None, None
    if q == "gap_exceeded":
        frames = [f for f in (cast.get("frame_before"), cast.get("frame_after")) if f]
        f = min(frames, key=lambda f: abs(f["offset_ms"]))
        return f.get("position"), f.get("view")
    ip = cast.get("interpolated") or {}
    return ip.get("position"), ip.get("view")


# ---------------------------------------------------------------- one series

def pos_of(side: dict | None) -> dict | None:
    return (((side or {}).get("state") or {}).get("game") or {}).get("position")


def kill_weapon(ev: dict) -> str | None:
    wk = (((ev["actor"].get("stateDelta") or {}).get("game") or {}).get("weaponKills")) or {}
    return next(iter(wk), None) if isinstance(wk, dict) else None


def damage_source(ev: dict) -> tuple[str | None, int]:
    g = ((ev["actor"].get("stateDelta") or {}).get("game") or {})
    srcs = g.get("damageDealtSources") or []
    name = srcs[0]["source"]["name"] if srcs else None
    return name, int(g.get("damageDealt") or 0)


UNDO_LISTS = {"player-!used-ability": "casts", "player-!damaged-player": "damage",
              "player-!killed-player": "kills", "player-!completed-plantBomb": "spike",
              "player-!completed-defuseBomb": "spike", "player-!completed-explodeBomb": "spike"}


def undo(game_rounds: dict[int, dict], current: dict[str, int], gid: str, kind: str, ev: dict) -> None:
    """Reverse an earlier event (GRID marks these with '!'): drop the latest matching record."""
    if kind == "game-!started-round":
        n = (ev.get("target") or {}).get("state", {}).get("sequenceNumber") or current.get(gid)
        game_rounds.pop(n, None)
        if game_rounds:
            current[gid] = max(game_rounds)
        else:
            current.pop(gid, None)
        return
    if gid not in current or current[gid] not in game_rounds:
        return
    rnd = game_rounds[current[gid]]
    if kind == "team-!won-round":
        rnd["winner"] = rnd["won_at"] = rnd["win_type"] = None
    elif kind == "round-!ended-freezetime":
        rnd["buy_end"] = None
    elif kind == "game-!ended-round":
        rnd["end"] = None
    elif kind in UNDO_LISTS:
        items = rnd[UNDO_LISTS[kind]]
        actor = (ev.get("actor") or {}).get("id")
        for i in range(len(items) - 1, -1, -1):
            if items[i]["p" if "p" in items[i] else ("a" if "a" in items[i] else "k")] == actor:
                del items[i]
                break


def scan_feed(grid: Path, series_id: str, game_ids: set[str]):
    """Walk the feed once and collect raw per-round events for each wanted game."""
    rounds: dict[str, dict[int, dict]] = defaultdict(dict)   # game -> n -> round
    current: dict[str, int] = {}
    rolled_back: set[str] = set()
    undone = Counter()
    for env in read_zst_jsonl(grid / "val" / f"events_{series_id}_grid.jsonl.zst"):
        t = to_seconds(env["occurredAt"])
        for ev in env["events"]:
            kind = ev["type"]
            if kind == "series-!started-game":
                rolled_back.add(ev["target"]["id"])
                continue
            games = (ev.get("seriesState") or {}).get("games") or []
            gid = games[-1]["id"] if games else None
            if gid not in game_ids:
                continue
            if "-!" in kind:            # GRID reversed an earlier event in a real game: undo it
                undone[kind] += 1
                undo(rounds[gid], current, gid, kind, ev)
                continue

            if kind == "game-started-round":
                st = ev["target"]["state"]
                n = st["sequenceNumber"]
                current[gid] = n
                rounds[gid][n] = {"n": n, "start": t, "buy_end": None, "end": None, "won_at": None,
                                  "sides": {tm["id"]: tm.get("side") for tm in st.get("teams", [])},
                                  "winner": None, "win_type": None, "buys": None,
                                  "casts": [], "damage": [], "kills": [], "spike": []}
                continue
            if gid not in current:
                continue
            rnd = rounds[gid][current[gid]]
            a = ev.get("actor") or {}
            ast = a.get("state") or {}

            if kind == "round-ended-freezetime":
                rnd["buy_end"] = t
                if ev.get("includesFullState"):
                    rnd["buys"] = team_buys(games[-1]) or None
            elif kind == "team-won-round":
                rnd["winner"] = a["id"]
                rnd["won_at"] = t
                rnd["win_type"] = ((a.get("stateDelta") or {}).get("round") or {}).get("winType")
            elif kind == "game-ended-round":
                rnd["end"] = t
            elif kind == "player-used-ability":
                rnd["casts"].append({"eid": ev["id"], "t": t, "p": a["id"], "ab": ev["target"]["id"],
                                     "pos": pos_of(a)})
            elif kind == "player-damaged-player":
                src, amt = damage_source(ev)
                rnd["damage"].append({"t": t, "a": a["id"], "v": ev["target"]["id"], "src": src, "amt": amt,
                                      "apos": pos_of(a), "vpos": pos_of(ev["target"])})
            elif kind == "player-killed-player":
                rnd["kills"].append({"t": t, "k": a["id"], "v": ev["target"]["id"], "w": kill_weapon(ev),
                                     "kpos": pos_of(a), "vpos": pos_of(ev["target"])})
            elif kind in ("player-completed-plantBomb", "player-completed-defuseBomb", "player-completed-explodeBomb"):
                what = {"player-completed-plantBomb": "plant", "player-completed-defuseBomb": "defuse",
                        "player-completed-explodeBomb": "explode"}[kind]
                rnd["spike"].append({"t": t, "type": what, "p": a["id"], "pos": pos_of(a),
                                     "team": ast.get("teamId")})
    return rounds, rolled_back, undone


def build_game(game: dict, rounds: dict[int, dict], sup: list[dict], roster: dict[str, dict],
               mp: MapInfo, agent_names: dict, ability_names: dict, series_row: dict, stats: Counter) -> dict:
    gid = game["game_id"]
    by_eid = {c["grid_event_id"]: c for c in sup if c.get("grid_event_id")}
    extra = sorted((c for c in sup if not c.get("in_grid")), key=lambda c: c["occurred_at"])

    def team_of(pid: str) -> str | None:
        return (roster.get(pid) or {}).get("team")

    def uv(p: dict | None):
        if not p:
            return None
        u, v = mp.uv(p["x"], p["y"])
        return [r4(u), r4(v)]

    def aim(pos: dict, view: dict | None):
        """Unit aim direction on the minimap image, plus 'looking toward' callout and pitch."""
        if not view:
            return None
        h = math.hypot(view["x"], view["y"])
        if h < 1e-6:
            return None
        ex, ey = pos["x"] + view["x"] / h * AIM_PROBE_CM, pos["y"] + view["y"] / h * AIM_PROBE_CM
        u0, v0 = mp.uv(pos["x"], pos["y"])
        u1, v1 = mp.uv(ex, ey)
        d = math.hypot(u1 - u0, v1 - v0) or 1
        pitch = math.degrees(math.atan2(view.get("z", 0), h))
        return {"d": [r4((u1 - u0) / d), r4((v1 - v0) / d)], "to": mp.callout(ex, ey), "pitch": round(pitch)}

    used_extra: set[int] = set()
    out_rounds = []
    economy = classify_rounds({n: R["buys"] for n, R in rounds.items() if R.get("buys")},
                              {n: R["winner"] for n, R in rounds.items()})
    for n in sorted(rounds):
        R = rounds[n]
        t0 = R["buy_end"] or R["start"]                      # 0:00 = barriers drop
        t_end = R["end"] or R["won_at"] or t0
        rel = lambda t: round(t - t0, 1)  # noqa: E731

        # ---- utility
        casts = []
        for c in R["casts"]:
            s = by_eid.get(c["eid"])
            pos, view, src = None, None, "grid"
            if s:
                pos, view = standing(s)
                if pos:
                    src = "sup"
            if not pos:
                pos = c["pos"]
            if not pos:
                stats["cast_no_position"] += 1
                continue
            stats[f"cast_pos_{src}"] += 1
            casts.append({"t": rel(c["t"]), "p": c["p"], "ab": c["ab"], "slot": (s or {}).get("slot"),
                          "xy": uv(pos), "aim": aim(pos, view) if src == "sup" else None,
                          "src": src, "at": mp.callout(pos["x"], pos["y"])})
        # casts the main feed doesn't have (mostly buy phase): place them in this round by time
        for i, s in enumerate(extra):
            if i in used_extra or s.get("player_id") not in roster:
                continue
            ts = to_seconds(s["occurred_at"])
            if R["start"] <= ts <= t_end:
                pos, view = standing(s)
                if not pos:
                    continue
                used_extra.add(i)
                stats["cast_pos_sup_not_in_grid"] += 1
                casts.append({"t": rel(ts), "p": s["player_id"], "ab": s.get("ability") or "unknown",
                              "slot": s.get("slot"), "xy": uv(pos), "aim": aim(pos, view), "src": "sup",
                              "notInGrid": True, "at": mp.callout(pos["x"], pos["y"])})
        casts.sort(key=lambda c: c["t"])
        for i, c in enumerate(casts):
            c["id"] = i

        # ---- kills (weapon falls back to the killer's last damage source on the victim)
        kills = []
        for k in R["kills"]:
            w = k["w"]
            if not w:
                prev = [d for d in R["damage"] if d["a"] == k["k"] and d["v"] == k["v"] and d["t"] <= k["t"] + 0.05]
                w = prev[-1]["src"] if prev else None
                stats["kill_weapon_from_damage" if w else "kill_weapon_unknown"] += 1
            kills.append({"t": rel(k["t"]), "k": k["k"], "v": k["v"], "w": w,
                          "kxy": uv(k["kpos"]), "vxy": uv(k["vpos"]),
                          "at": mp.callout(k["vpos"]["x"], k["vpos"]["y"]) if k["vpos"] else ""})
        kills.sort(key=lambda k: k["t"])

        # ---- first damage (= first contact of the round, often before the first kill)
        first_damage = None
        if R["damage"]:
            d = min(R["damage"], key=lambda d: d["t"])
            first_damage = {"t": rel(d["t"]), "a": d["a"], "v": d["v"], "src": d["src"], "amt": d["amt"],
                            "axy": uv(d["apos"]), "vxy": uv(d["vpos"]),
                            "at": mp.callout(d["vpos"]["x"], d["vpos"]["y"]) if d["vpos"] else ""}

        # ---- first contact = first kill + everyone involved in the 5 s before + utility in the 10 s before
        first_contact = None
        if kills:
            fk = kills[0]
            t_fk = fk["t"]
            involved: dict[str, dict] = {}

            def touch(pid, xy, t, what):
                if pid in (fk["k"], fk["v"]) or not xy:
                    return
                if pid not in involved or involved[pid]["t"] <= t:
                    involved[pid] = {"p": pid, "xy": xy, "t": t, "what": what}

            for d in R["damage"]:
                t = rel(d["t"])
                if t_fk - INVOLVED_WINDOW_S <= t <= t_fk:
                    touch(d["a"], uv(d["apos"]), t, "dealt damage")
                    touch(d["v"], uv(d["vpos"]), t, "took damage")
            for c in casts:
                if t_fk - INVOLVED_WINDOW_S <= c["t"] <= t_fk:
                    touch(c["p"], c["xy"], c["t"], f"used {ability_names.get(c['ab'], c['ab'])}")
            first_contact = {
                "kill": 0,
                "involved": sorted(involved.values(), key=lambda x: x["t"]),
                "utility": [c["id"] for c in casts if t_fk - UTILITY_WINDOW_S <= c["t"] <= t_fk],
                "winner": team_of(fk["k"]),
            }

        spike = [{"t": rel(s["t"]), "type": s["type"], "p": s["p"], "xy": uv(s["pos"]),
                  "at": mp.callout(s["pos"]["x"], s["pos"]["y"]) if s["pos"] else ""}
                 for s in R["spike"]]
        # the explode event's actor position is wherever that player happened to be; the spike
        # itself blows up where it was planted
        plant = next((s for s in spike if s["type"] == "plant"), None)
        for s in spike:
            if s["type"] == "explode" and plant:
                s["xy"], s["at"] = plant["xy"], plant["at"]

        out_rounds.append({
            "n": n, "sides": R["sides"], "winner": R["winner"], "winType": R["win_type"],
            "buyPhase": round(t0 - R["start"], 1), "length": round(((R["won_at"] or t_end) - t0), 1),
            "casts": casts, "kills": kills, "spike": spike,
            "firstDamage": first_damage, "firstContact": first_contact,
            "damageEvents": len(R["damage"]),
            # {team id: {"type": pistol|eco|force|full|None, "avg": avg loadout per player, "bonus": bool}}
            "economy": economy.get(n, {}),
        })

    teams = [{"id": game["team1_id"], "name": game["team1_name"], "score": int(game["team1_score"] or 0)},
             {"id": game["team2_id"], "name": game["team2_name"], "score": int(game["team2_score"] or 0)}]
    used_abilities = sorted({c["ab"] for r in out_rounds for c in r["casts"]})
    for ab in used_abilities:
        if ab not in ability_names:
            stats[f"ability_name_unknown:{ab}"] += 1
    return {
        "seriesId": game["series_id"], "gameId": gid, "gameNumber": int(game["game_number"]),
        "event": series_row.get("event", ""), "stage": series_row.get("stage", ""),
        "date": (game.get("started_at") or series_row.get("scheduled_start", ""))[:10],
        "map": {"name": mp.name, "image": mp.image,
                "callouts": [{"name": c["name"], "xy": uv(c)} for c in mp.callouts]},
        "teams": teams, "winner": game["winner_team_id"],
        "players": {pid: {"name": p["name"], "team": p["team"], "agent": p["agent"],
                          "agentName": agent_names.get(p["agent"], p["agent"].title())}
                    for pid, p in roster.items()},
        "abilityNames": {ab: ability_names.get(ab, ab.replace("-", " ").title()) for ab in used_abilities},
        "rounds": out_rounds,
        "settings": {"involvedWindowS": INVOLVED_WINDOW_S, "utilityWindowS": UTILITY_WINDOW_S},
    }


def build_series(grid: Path, series_id: str, ctx: dict) -> list[dict]:
    games = [g for g in ctx["games"] if g["series_id"] == series_id and g["finished"] == "True"]
    if not games:
        print(f"  {series_id}: no finished games in meta/games.csv, skipped")
        return []
    game_ids = {g["game_id"] for g in games}
    rounds, rolled_back, undone = scan_feed(grid, series_id, game_ids)
    sup_path = grid / "val-ability-supplements" / f"{series_id}.jsonl.zst"
    sup_by_game: dict[str, list] = defaultdict(list)
    if sup_path.exists():
        for c in read_zst_jsonl(sup_path):
            sup_by_game[c["game_id"]].append(c)

    LOCAL_OUT.mkdir(parents=True, exist_ok=True)
    entries = []
    for g in sorted(games, key=lambda g: int(g["game_number"])):
        gid = g["game_id"]
        if gid in rolled_back:
            print(f"  {series_id} game {g['game_number']}: rolled back (restarted map), skipped")
            continue
        mp = ctx["maps"].get(g["map"].lower())
        if not mp or not rounds.get(gid):
            print(f"  {series_id} game {g['game_number']} ({g['map']}): no map info or no rounds, skipped")
            continue
        roster = {r["player_id"]: {"name": r["player_name"], "team": r["team_id"], "agent": r["character_id"]}
                  for r in ctx["rosters"] if r["game_id"] == gid}
        stats = Counter()
        data = build_game(g, rounds[gid], sup_by_game.get(gid, []), roster, mp,
                          ctx["agent_names"], ctx["ability_names"], ctx["series"].get(series_id, {}), stats)
        name = f"{series_id}_{g['game_number']}.json"
        (LOCAL_OUT / name).write_text(json.dumps(data, separators=(",", ":")))
        t = {x["id"]: x for x in data["teams"]}
        entries.append({"file": name, "seriesId": series_id, "gameNumber": data["gameNumber"],
                        "map": mp.name, "teams": data["teams"], "winner": data["winner"],
                        "rounds": len(data["rounds"]), "date": data["date"],
                        "event": data["event"], "stage": data["stage"]})
        casts = sum(len(r["casts"]) for r in data["rounds"])
        print(f"  {series_id} game {g['game_number']} {mp.name:8s} "
              f"{' vs '.join(f'{x['name']} {x['score']}' for x in t.values())}: "
              f"{len(data['rounds'])} rounds, {casts} casts, {dict(stats)}"
              + (f" undone events skipped: {dict(undone)}" if undone else ""))
    return entries


_CTX: dict = {}


def load_ctx(grid: Path) -> dict:
    agent_names, ability_names = load_agent_names()
    return {
        "games": [g for g in read_csv(grid / "meta" / "games.csv") if g["title"] == "val"],
        "rosters": [r for r in read_csv(grid / "meta" / "rosters.csv") if r["title"] == "val"],
        "series": {r["series_id"]: r for r in read_csv(grid / "val" / "series.csv")},
        "maps": load_maps(), "agent_names": agent_names, "ability_names": ability_names,
    }


def _init_worker(grid: str) -> None:
    _CTX.update(load_ctx(Path(grid)))


def _work(args: tuple[str, str]) -> list[dict]:
    grid, sid = args
    try:
        return build_series(Path(grid), sid, _CTX)
    except Exception as exc:  # one broken file must not stop the rest
        print(f"  {sid}: FAILED {type(exc).__name__}: {exc}")
        return []


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("series", nargs="*", help="GRID series ids (default: every match of --team)")
    ap.add_argument("--team", nargs="*", default=DEFAULT_TEAMS, help="team ids (3429 = Cloud9 GC, 79 = Cloud9)")
    ap.add_argument("--all", action="store_true", help="every match in the data (~10 min on 14 cores, ~350 MB)")
    ap.add_argument("--workers", type=int, help="parallel processes (default: CPU cores - 2)")
    ap.add_argument("--grid", default=str(DEFAULT_GRID), help="path to the GRID data folder")
    args = ap.parse_args()
    grid = Path(args.grid)

    ctx = load_ctx(grid)
    if args.all:
        series_ids = sorted({g["series_id"] for g in ctx["games"]})
    else:
        series_ids = args.series or sorted({g["series_id"] for g in ctx["games"]
                                            if set(args.team) & {g["team1_id"], g["team2_id"]}})
    print(f"building {len(series_ids)} series -> {LOCAL_OUT}")

    index_path = LOCAL_OUT / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {"games": []}
    keep = [e for e in index["games"] if e["seriesId"] not in set(series_ids)]
    new = []
    if len(series_ids) <= 3:
        for sid in series_ids:
            new += build_series(grid, sid, ctx)
    else:
        LOCAL_OUT.mkdir(parents=True, exist_ok=True)
        workers = args.workers or max(1, (os.cpu_count() or 2) - 2)
        with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker, initargs=(str(grid),)) as pool:
            for entries in pool.map(_work, [(str(grid), s) for s in series_ids], chunksize=1):
                new += entries
    index = {"focusTeams": DEFAULT_TEAMS,
             "games": sorted(keep + new, key=lambda e: (e["date"], e["seriesId"], e["gameNumber"]), reverse=True)}
    LOCAL_OUT.mkdir(parents=True, exist_ok=True)
    index_path.write_text(json.dumps(index, indent=1))
    print(f"wrote {len(new)} games + index.json to {LOCAL_OUT} (git-ignored, never commit)")


if __name__ == "__main__":
    main()
