"""Recon pipeline: Match Viewer data (one game, round by round).

For every map (GRID "game") of a match (GRID "series") this writes one JSON file
with, per round: every ability cast (where the caster stood + aim), every kill,
the first contact (first kill + who was involved just before it), spike
spike plant/defuse/explosion, the round result, and each team's round type (pistol / eco /
force / full buy, from the end-of-buy money snapshot; see pipeline/economy.py).

Everything comes from the DuckDB database (pipeline/ingest.py): the games GRID lists as finished in
meta/games.csv (meta_games), their rounds and events (rounds, team_rounds, kills, damage_events,
ability_casts, spike_events), and GRID's rosters (meta_rosters).

Examples:
    # every Cloud9 (79) and Cloud9 GC (3429) match (the default)
    .venv/bin/python pipeline/build_match.py
    # just one or more matches
    .venv/bin/python pipeline/build_match.py 2972883 2972913
    # every match of some other team
    .venv/bin/python pipeline/build_match.py --team 52324
    # every match in the data, in parallel (~1-2 min on 14 cores, ~300 MB)
    .venv/bin/python pipeline/build_match.py --all

Data licence: this is per-event match data (an "extracted copy" of the GRID
data), so it is ONLY written to web/local-data/match/, which is git-ignored and
only served by `npm run dev`. It must never be committed or put in public-data/.
"""
from __future__ import annotations

import argparse
import json
import math
import os
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import db
from common import LOCAL
from geometry import MapInfo, load_agent_names, load_maps

LOCAL_OUT = LOCAL / "match"              # git-ignored, dev-server only

DEFAULT_TEAMS = ["3429", "79"]   # Cloud9 GC, Cloud9
INVOLVED_WINDOW_S = 5            # "who was involved" = did something in the 5 s before first blood
UTILITY_WINDOW_S = 10            # "utility before first contact" = casts in the 10 s before it
AIM_PROBE_CM = 1200              # "looking toward" = nearest callout ~12 m along the aim


# ---------------------------------------------------------------- small helpers

def r4(v: float) -> float:
    return round(v, 4)


def point(x, y, z) -> dict | None:
    """A position from three columns (None if the event had none)."""
    return None if x is None else {"x": x, "y": y, "z": z}


# ---------------------------------------------------------------- one game from the database

def load_rounds(con, gid: str) -> dict[int, dict]:
    """Every round of a game with its events, in feed order (times: Unix seconds; t = round time, 0.1 s)."""
    rounds: dict[int, dict] = {}
    for n, start, buy_end, end, won_at, winner, win_type, buy_phase, length in con.execute("""
            SELECT round_number, started_at, buy_ended_at, ended_at, won_at, winner_team_id, win_type,
                   buy_phase_s, length_s
            FROM rounds WHERE game_id = ? ORDER BY round_number""", [gid]).fetchall():
        rounds[n] = {"n": n, "start": db.epoch(start), "buy_end": db.epoch(buy_end), "end": db.epoch(end),
                     "won_at": db.epoch(won_at), "winner": winner, "win_type": win_type,
                     "buy_phase": buy_phase, "length": length, "sides": {}, "economy": {},
                     "casts": [], "damage": [], "kills": [], "spike": []}
    for n, tid, side_no, side, rt, avg, bonus in con.execute("""
            SELECT round_number, team_id, side_no, side, round_type, avg_loadout, bonus
            FROM team_rounds WHERE game_id = ? ORDER BY round_number, side_no NULLS LAST, team_id""", [gid]).fetchall():
        if side_no is not None:                  # the teams GRID's round state lists, in its order
            rounds[n]["sides"][tid] = side
        if bonus is not None:                    # economy.classify_rounds() result
            rounds[n]["economy"][tid] = {"type": rt, "avg": avg, "bonus": bonus}
    for R in rounds.values():                    # teams sorted by id, like classify_rounds()
        R["economy"] = dict(sorted(R["economy"].items()))
    for n, *c in con.execute("""
            SELECT round_number, cast_id, round_time_s, player_id, ability, feed_x, feed_y, feed_z
            FROM ability_casts WHERE game_id = ? AND in_feed ORDER BY round_number, cast_no""", [gid]).fetchall():
        rounds[n]["casts"].append({"eid": c[0], "t": c[1], "p": c[2], "ab": c[3], "pos": point(*c[4:])})
    for n, *d in con.execute("""
            SELECT round_number, occurred_at, round_time_s, attacker_id, victim_id, source, amount,
                   attacker_x, attacker_y, attacker_z, victim_x, victim_y, victim_z
            FROM damage_events WHERE game_id = ? ORDER BY round_number, damage_no""", [gid]).fetchall():
        rounds[n]["damage"].append({"at": d[0], "t": d[1], "a": d[2], "v": d[3], "src": d[4], "amt": d[5],
                                    "apos": point(*d[6:9]), "vpos": point(*d[9:12])})
    for n, *k in con.execute("""
            SELECT round_number, round_time_s, killer_id, victim_id, weapon, weapon_from_damage,
                   killer_x, killer_y, killer_z, victim_x, victim_y, victim_z
            FROM kills WHERE game_id = ? ORDER BY round_number, kill_no""", [gid]).fetchall():
        rounds[n]["kills"].append({"t": k[0], "k": k[1], "v": k[2], "w": k[3], "w_from_damage": k[4],
                                   "kpos": point(*k[5:8]), "vpos": point(*k[8:11])})
    for n, *s in con.execute("""
            SELECT round_number, round_time_s, event, player_id, x, y, z
            FROM spike_events WHERE game_id = ? ORDER BY round_number, spike_no""", [gid]).fetchall():
        rounds[n]["spike"].append({"t": s[0], "type": s[1], "p": s[2], "pos": point(*s[3:])})
    return rounds


def load_supplement(con, gid: str) -> list[dict]:
    """The game's ability-supplement rows in file order: standing position + aim (grid_events.standing rules)."""
    return [{"grid_event_id": eid, "in_grid": in_grid, "ts": db.epoch(ts), "player_id": pid, "ability": ab,
             "slot": slot, "pos": point(x, y, z), "view": point(vx, vy, vz)}
            for eid, in_grid, ts, pid, ab, slot, x, y, z, vx, vy, vz in con.execute("""
                SELECT sup_event_id, sup_in_grid, sup_occurred_at, player_id, ability, slot, x, y, z,
                       view_x, view_y, view_z
                FROM ability_casts WHERE game_id = ? AND in_supplement ORDER BY sup_line""", [gid]).fetchall()]


# ---------------------------------------------------------------- one game -> Match Viewer file

def build_game(game: dict, rounds: dict[int, dict], sup: list[dict], roster: dict[str, dict],
               mp: MapInfo, agent_names: dict, ability_names: dict, series_row: dict, stats: Counter) -> dict:
    gid = game["game_id"]
    by_eid = {c["grid_event_id"]: c for c in sup if c.get("grid_event_id")}
    # supplement casts the main feed doesn't have, by time (placed into rounds below)
    extra = sorted((c for c in sup if not c.get("in_grid")), key=lambda c: c["ts"])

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
    for n in sorted(rounds):
        R = rounds[n]
        t0 = R["buy_end"] or R["start"]                      # 0:00 = barriers drop
        t_end = R["end"] or R["won_at"] or t0
        rel = lambda t: round(t - t0, 1)  # noqa: E731

        # ---- utility (feed casts; t is already the round time)
        casts = []
        for c in R["casts"]:
            s = by_eid.get(c["eid"])
            pos, view, src = None, None, "grid"
            if s:
                pos, view = s["pos"], s["view"]
                if pos:
                    src = "sup"
            if not pos:
                pos = c["pos"]
            if not pos:
                stats["cast_no_position"] += 1
                continue
            stats[f"cast_pos_{src}"] += 1
            casts.append({"t": c["t"], "p": c["p"], "ab": c["ab"], "slot": (s or {}).get("slot"),
                          "xy": uv(pos), "aim": aim(pos, view) if src == "sup" else None,
                          "src": src, "at": mp.callout(pos["x"], pos["y"])})
        # casts the main feed doesn't have (mostly buy phase): place them in this round by time (t from the
        # supplement's own clock)
        for i, s in enumerate(extra):
            if i in used_extra or s.get("player_id") not in roster:
                continue
            ts = s["ts"]
            if R["start"] <= ts <= t_end:
                pos, view = s["pos"], s["view"]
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

        # ---- kills (the weapon already falls back to the killer's last damage source on the victim, see ingest)
        kills = []
        for k in R["kills"]:
            w = k["w"]
            if k["w_from_damage"] or not w:
                stats["kill_weapon_from_damage" if w else "kill_weapon_unknown"] += 1
            kills.append({"t": k["t"], "k": k["k"], "v": k["v"], "w": w,
                          "kxy": uv(k["kpos"]), "vxy": uv(k["vpos"]),
                          "at": mp.callout(k["vpos"]["x"], k["vpos"]["y"]) if k["vpos"] else ""})
        kills.sort(key=lambda k: k["t"])

        # ---- first damage (= first contact of the round, often before the first kill)
        first_damage = None
        if R["damage"]:
            d = min(R["damage"], key=lambda d: d["at"])
            first_damage = {"t": d["t"], "a": d["a"], "v": d["v"], "src": d["src"], "amt": d["amt"],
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
                t = d["t"]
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

        spike = [{"t": s["t"], "type": s["type"], "p": s["p"], "xy": uv(s["pos"]),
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
            "buyPhase": R["buy_phase"], "length": R["length"],
            "casts": casts, "kills": kills, "spike": spike,
            "firstDamage": first_damage, "firstContact": first_contact,
            "damageEvents": len(R["damage"]),
            # {team id: {"type": pistol|eco|force|full|None, "avg": avg loadout per player, "bonus": bool}}
            "economy": R["economy"],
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
        "patch": game.get("patch") or None,   # game version from meta/games.csv, e.g. "12.07"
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


def build_series(series_id: str, ctx: dict, con) -> list[dict]:
    games = [g for g in ctx["games"] if g["series_id"] == series_id and g["finished"]]
    if not games:
        print(f"  {series_id}: no finished games in meta/games.csv, skipped")
        return []
    rolled_back = {gid for (gid,) in con.execute(
        "SELECT game_id FROM games WHERE series_id = ? AND rolled_back", [series_id]).fetchall()}

    LOCAL_OUT.mkdir(parents=True, exist_ok=True)
    entries = []
    for g in sorted(games, key=lambda g: int(g["game_number"])):
        gid = g["game_id"]
        if gid in rolled_back:
            print(f"  {series_id} game {g['game_number']}: rolled back (restarted map), skipped")
            continue
        mp = ctx["maps"].get(g["map"].lower())
        rounds = load_rounds(con, gid)
        if not mp or not rounds:
            print(f"  {series_id} game {g['game_number']} ({g['map']}): no map info or no rounds, skipped")
            continue
        roster = {}
        for pid, name, team, agent in con.execute(
                "SELECT player_id, player_name, team_id, agent FROM meta_rosters WHERE game_id = ? ORDER BY row_no",
                [gid]).fetchall():
            roster[pid] = {"name": name or "", "team": team or "", "agent": agent or ""}
        stats = Counter()
        data = build_game(g, rounds, load_supplement(con, gid), roster, mp,
                          ctx["agent_names"], ctx["ability_names"], ctx["series"].get(series_id, {}), stats)
        name = f"{series_id}_{g['game_number']}.json"
        (LOCAL_OUT / name).write_text(json.dumps(data, separators=(",", ":")))
        t = {x["id"]: x for x in data["teams"]}
        entries.append({"file": name, "seriesId": series_id, "gameNumber": data["gameNumber"],
                        "map": mp.name, "teams": data["teams"], "winner": data["winner"],
                        "rounds": len(data["rounds"]), "date": data["date"], "patch": data["patch"],
                        "event": data["event"], "stage": data["stage"]})
        casts = sum(len(r["casts"]) for r in data["rounds"])
        print(f"  {series_id} game {g['game_number']} {mp.name:8s} "
              f"{' vs '.join(f'{x['name']} {x['score']}' for x in t.values())}: "
              f"{len(data['rounds'])} rounds, {casts} casts, {dict(stats)}")
    return entries


_CTX: dict = {}


def load_ctx(con) -> dict:
    """GRID's game list, schedule and the public map / agent reference (shared by every series).
    CSV text columns come back as "" rather than NULL, like the CSV itself."""
    agent_names, ability_names = load_agent_names()
    games = []
    for g in db.rows(con, "SELECT * EXCLUDE (row_no) FROM meta_games ORDER BY row_no"):
        g = {k: ("" if v is None and k not in ("started_at", "team1_score", "team2_score") else v) for k, v in g.items()}
        g["started_at"] = g["started_at"].strftime("%Y-%m-%d") if g["started_at"] else ""
        games.append(g)
    series = {}
    for s in db.rows(con, "SELECT series_id, event, stage, scheduled_start FROM meta_series"):
        series[s["series_id"]] = {"event": s["event"] or "", "stage": s["stage"] or "",
                                  "scheduled_start": s["scheduled_start"].strftime("%Y-%m-%d") if s["scheduled_start"] else ""}
    return {"games": games, "series": series, "maps": load_maps(),
            "agent_names": agent_names, "ability_names": ability_names}


def _init_worker() -> None:
    _CTX["con"] = db.connect()
    _CTX.update(load_ctx(_CTX["con"]))


def _work(sid: str) -> list[dict]:
    try:
        return build_series(sid, _CTX, _CTX["con"])
    except Exception as exc:  # one broken match must not stop the rest
        print(f"  {sid}: FAILED {type(exc).__name__}: {exc}")
        return []


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("series", nargs="*", help="GRID series ids (default: every match of --team)")
    ap.add_argument("--team", nargs="*", default=DEFAULT_TEAMS, help="team ids (3429 = Cloud9 GC, 79 = Cloud9)")
    ap.add_argument("--all", action="store_true", help="every match in the data (~1-2 min on 14 cores, ~300 MB)")
    ap.add_argument("--workers", type=int, help="parallel processes (default: CPU cores - 2)")
    args = ap.parse_args()

    con = db.connect()
    ctx = load_ctx(con)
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
            new += build_series(sid, ctx, con)
    else:
        con.close()   # the workers open their own read-only connections
        LOCAL_OUT.mkdir(parents=True, exist_ok=True)
        workers = args.workers or max(1, (os.cpu_count() or 2) - 2)
        with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker) as pool:
            for entries in pool.map(_work, series_ids, chunksize=1):
                new += entries
    index = {"focusTeams": DEFAULT_TEAMS,
             "games": sorted(keep + new, key=lambda e: (e["date"], e["seriesId"], e["gameNumber"]), reverse=True)}
    LOCAL_OUT.mkdir(parents=True, exist_ok=True)
    index_path.write_text(json.dumps(index, indent=1))
    print(f"wrote {len(new)} games + index.json to {LOCAL_OUT} (git-ignored, never commit)")


if __name__ == "__main__":
    main()
