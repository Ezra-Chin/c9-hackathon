"""Recon pipeline, step 2: one overview file per team, built from the valid maps in the database.

Input:  pipeline/out/recon.duckdb (made by ingest.py; local only). The per-team side / pistol / score
        counts of every map come straight from SQL (db.TEAM_MAP_SQL, via db.map_summaries).
Output (git-ignored like all generated data, aggregates only, no per-event data):
    public-data/teams/index.json      every team: id, name, league/region, maps, series, date range
    public-data/teams/{teamId}.json   the team page "Overview": record, map pool with attack/defense
                                      round win %, most-played comps per map, roster, match history (with
                                      each map's patch), plus `by_patch`: the same numbers as summable
                                      counts per patch ("12.07") for the website's patch filter
    public-data/maps.json             minimap image + callouts for every map (public valorant-api.com data)
    public-data/agents.json           agent roles, icons and ability names (public valorant-api.com data)

Run (a couple of seconds):
    .venv/bin/python pipeline/build_teams.py
"""
from __future__ import annotations

import json
from collections import Counter, defaultdict

import db
from common import PUBLIC, patch_major
from geometry import AGENTS_REF, MAPS_REF

TEAMS_OUT = PUBLIC / "teams"

RECENT_SERIES = 10   # how many recent matches to list on the team page
TOP_COMPS = 3        # comps shown per map


def pct(won: int, played: int) -> float | None:
    return round(100 * won / played, 1) if played else None


def stage_of(tournament: str) -> str:
    """'VCT Americas - Stage 1 2025 (Regular Season: Group B)' -> 'Regular Season · Group B'."""
    if "(" not in tournament:
        return ""
    parts = [p.strip() for p in tournament.split("(", 1)[1].rstrip(")").split(":")]
    return " · ".join(dict.fromkeys(p for p in parts if p))


def side_block(played: int, won: int) -> dict:
    return {"played": played, "won": won, "pct": pct(won, played)}


def build_team(team_id: str, maps: list[dict]) -> dict:
    """Overview for one team from the maps it played (each map dict is a db.map_summaries() entry)."""
    maps = sorted(maps, key=lambda m: m["date"])
    mine = lambda m: next(t for t in m["teams"] if t["id"] == team_id)      # noqa: E731
    theirs = lambda m: next(t for t in m["teams"] if t["id"] != team_id)    # noqa: E731

    names = Counter(mine(m)["name"] for m in maps)
    latest = maps[-1]
    rounds = defaultdict(lambda: [0, 0])  # side -> [played, won]
    pistols = [0, 0]
    for m in maps:
        t = mine(m)
        for side, r in t["rounds"].items():
            rounds[side][0] += r["played"]
            rounds[side][1] += r["won"]
        pistols[0] += t["pistols"]["played"]
        pistols[1] += t["pistols"]["won"]

    # ---- map pool
    pool = []
    by_map = defaultdict(list)
    for m in maps:
        by_map[m["map"]].append(m)
    for name, ms in by_map.items():
        won = sum(1 for m in ms if m["winner"] == team_id)
        atk = [sum(mine(m)["rounds"]["attacker"][k] for m in ms) for k in ("played", "won")]
        dfn = [sum(mine(m)["rounds"]["defender"][k] for m in ms) for k in ("played", "won")]
        comps = Counter(tuple(sorted(p["agent"] for p in mine(m)["players"])) for m in ms)
        comp_wins = Counter(tuple(sorted(p["agent"] for p in mine(m)["players"])) for m in ms if m["winner"] == team_id)
        pool.append({
            "map": name, "played": len(ms), "won": won, "lost": len(ms) - won, "win_pct": pct(won, len(ms)),
            "attack": side_block(*atk), "defense": side_block(*dfn),
            "pistols": side_block(sum(mine(m)["pistols"]["played"] for m in ms), sum(mine(m)["pistols"]["won"] for m in ms)),
            "rounds_played": sum(m["rounds_played"] for m in ms),
            "comps": [{"agents": list(c), "count": n, "won": comp_wins.get(c, 0)} for c, n in comps.most_common(TOP_COMPS)],
            "last_played": ms[-1]["date"],
        })
    pool.sort(key=lambda p: (-p["played"], -(p["win_pct"] or 0)))

    # ---- roster: who played, how often, on what
    players: dict[str, dict] = {}
    for m in maps:
        for p in mine(m)["players"]:
            e = players.setdefault(p["id"], {"id": p["id"], "name": p["name"], "maps": 0, "agents": Counter(), "last_seen": ""})
            e["maps"] += 1
            e["agents"][p["agent"]] += 1
            e["name"] = p["name"]  # keep the latest spelling
            e["last_seen"] = m["date"]
    current = {p["id"] for p in mine(latest)["players"]}
    roster = sorted(players.values(), key=lambda e: (e["id"] not in current, -e["maps"]))
    roster = [{**e, "current": e["id"] in current,
               "agents": [{"agent": a, "maps": n} for a, n in e["agents"].most_common(4)]} for e in roster]

    # ---- recent results, grouped by match
    series: dict[str, dict] = {}
    for m in maps:
        s = series.setdefault(m["series_id"], {
            "series_id": m["series_id"], "date": m["date"], "event": m["event"], "stage": stage_of(m["tournament"]),
            "patch": m.get("patch"),
            "opponent": {"id": theirs(m)["id"], "name": theirs(m)["name"]},
            "maps_won": 0, "maps_lost": 0, "maps": []})
        won = m["winner"] == team_id
        s["maps_won" if won else "maps_lost"] += 1
        s["maps"].append({"map": m["map"], "game": m["game_number"], "score": mine(m)["score"],
                          "opp_score": theirs(m)["score"], "won": won, "first_side": mine(m)["first_side"],
                          "patch": m.get("patch")})
    for s in series.values():
        s["maps"].sort(key=lambda x: x["game"] or 0)
        s["patch"] = max((x["patch"] for x in s["maps"] if x["patch"]), default=None)  # newest patch in the match
    history = sorted(series.values(), key=lambda s: s["date"], reverse=True)
    recent = history[:RECENT_SERIES]

    agents = Counter(p["agent"] for m in maps for p in mine(m)["players"])
    events = Counter(m["event"] for m in maps)
    won_maps = sum(1 for m in maps if m["winner"] == team_id)
    return {
        "team": {"id": team_id, "name": mine(latest)["name"],
                 "other_names": [n for n in names if n != mine(latest)["name"]],
                 "league": latest["league"], "region": latest["region"]},
        "sample": {
            "maps": len(maps), "series": len(series),
            "rounds": sum(m["rounds_played"] for m in maps),
            "first": maps[0]["date"], "last": latest["date"],
            "events": [e for e, _ in events.most_common()],
        },
        "record": {"won": won_maps, "lost": len(maps) - won_maps, "win_pct": pct(won_maps, len(maps))},
        "rounds": {"attack": side_block(*rounds["attacker"]), "defense": side_block(*rounds["defender"]),
                   "pistols": side_block(*pistols)},
        "map_pool": pool,
        "agents": [{"agent": a, "picks": n} for a, n in agents.most_common()],
        "roster": roster,
        "recent": recent,
        "history": history,   # every match (series) in the data, newest first; results only
        # patches this team played, and summable per-patch slices of every number
        # above, so the website can filter by patch: sum the chosen slices, then work out % (see patch_slice)
        "patches": patch_list(maps),
        "by_patch": {p: patch_slice(team_id, [m for m in maps if patch_key(m) == p])
                     for p in sorted({patch_key(m) for m in maps}, key=patch_sort)},
        "note": "Only maps that passed Recon's validation are counted (see README: what counts as a match).",
    }


def patch_key(m: dict) -> str:
    """The patch a map was played on ("12.07"), "?" if GRID didn't say."""
    return m.get("patch") or "?"


def patch_sort(p: str) -> tuple:
    """'9.10' < '10.02' < '12.07' (numeric), unknown last."""
    try:
        return tuple(int(x) for x in p.split("."))
    except ValueError:
        return (10_000,)


def patch_list(maps: list[dict]) -> list[dict]:
    """[{patch: "12.07", major: "12", maps: 5}] oldest patch first (only patches this team played)."""
    n = Counter(patch_key(m) for m in maps)
    return [{"patch": p, "major": patch_major(p) or "?", "maps": n[p]} for p in sorted(n, key=patch_sort)]


def patch_slice(team_id: str, maps: list[dict]) -> dict:
    """The overview's raw counts for one patch. Everything is a count (or a first / last date), so the
    website can add slices for any set of big patches and derive the percentages itself.

    maps/won/rounds   maps played, maps won, rounds played
    first/last        first and last map date
    events            {event: maps}
    sides             {attack|defense|pistols: [played, won]}
    pool              {map: {n: maps, w: won, r: rounds, atk/def/pis: [played, won], last: date,
                             comps: [[agents..., maps, won], ...] (every comp, not just the top 3)}}
    roster            {player id: {name, maps, last, agents: {agent: maps}}}
    agents            {agent: picks}
    """
    maps = sorted(maps, key=lambda m: m["date"])
    mine = lambda m: next(t for t in m["teams"] if t["id"] == team_id)      # noqa: E731
    out = {"maps": len(maps), "won": sum(1 for m in maps if m["winner"] == team_id),
           "rounds": sum(m["rounds_played"] for m in maps), "first": maps[0]["date"], "last": maps[-1]["date"],
           "events": dict(Counter(m["event"] for m in maps)), "sides": {}, "pool": {}, "roster": {}, "agents": {}}
    for key, side in (("attack", "attacker"), ("defense", "defender")):
        out["sides"][key] = [sum(mine(m)["rounds"][side][k] for m in maps) for k in ("played", "won")]
    out["sides"]["pistols"] = [sum(mine(m)["pistols"][k] for m in maps) for k in ("played", "won")]
    for m in maps:
        t, won = mine(m), m["winner"] == team_id
        p = out["pool"].setdefault(m["map"], {"n": 0, "w": 0, "r": 0, "atk": [0, 0], "def": [0, 0], "pis": [0, 0],
                                               "last": "", "comps": {}})
        p["n"] += 1
        p["w"] += won
        p["r"] += m["rounds_played"]
        for k, side in (("atk", "attacker"), ("def", "defender")):
            p[k][0] += t["rounds"][side]["played"]
            p[k][1] += t["rounds"][side]["won"]
        p["pis"][0] += t["pistols"]["played"]
        p["pis"][1] += t["pistols"]["won"]
        p["last"] = m["date"]
        comp = tuple(sorted(x["agent"] for x in t["players"]))
        c = p["comps"].setdefault(comp, [0, 0])
        c[0] += 1
        c[1] += won
        for x in t["players"]:
            e = out["roster"].setdefault(x["id"], {"name": x["name"], "maps": 0, "last": "", "agents": Counter()})
            e["name"], e["last"] = x["name"], m["date"]
            e["maps"] += 1
            e["agents"][x["agent"]] += 1
            out["agents"][x["agent"]] = out["agents"].get(x["agent"], 0) + 1
    for p in out["pool"].values():
        p["comps"] = [[*comp, n, w] for comp, (n, w) in p["comps"].items()]
    for e in out["roster"].values():
        e["agents"] = dict(e["agents"])
    return out


def build_refs() -> None:
    """Public valorant-api.com reference data the website needs.

    public-data/maps.json:   minimap image, thumbnail and callouts (minimap 0-1 coords) per map
    public-data/agents.json: role, icon and ability names per agent (keys match the GRID agent ids)
    """
    data = json.loads(MAPS_REF.read_text())["data"]
    out = {}
    for m in data:
        if not m.get("callouts") or not m.get("displayIcon"):
            continue
        conv = lambda c: (c["location"]["y"] * m["xMultiplier"] + m["xScalarToAdd"],   # noqa: E731
                          c["location"]["x"] * m["yMultiplier"] + m["yScalarToAdd"])
        out[m["displayName"].lower()] = {
            "name": m["displayName"], "minimap": m["displayIcon"], "thumb": m["listViewIcon"], "splash": m["splash"],
            "callouts": [{"name": f'{c["superRegionName"]} {c["regionName"]}',
                          "x": round(conv(c)[0], 4), "y": round(conv(c)[1], 4)} for c in m["callouts"]],
        }
    (PUBLIC / "maps.json").write_text(json.dumps(out, indent=1))

    agents = {}
    for a in json.loads(AGENTS_REF.read_text())["data"]:
        agents[a["displayName"].lower()] = {
            "name": a["displayName"], "role": a["role"]["displayName"], "icon": a["displayIcon"],
            # GRID ability ids are the display names in kebab case ("Cyber Cage" -> "cyber-cage")
            "abilities": {x["displayName"].lower().replace(" ", "-").replace("/", "-"): x["displayName"]
                          for x in a["abilities"] if x["slot"] != "Passive"},
        }
    (PUBLIC / "agents.json").write_text(json.dumps(agents, indent=1))


def main() -> None:
    with db.connect() as con:
        maps = db.map_summaries(con)
    by_team: dict[str, list] = defaultdict(list)
    for m in maps:
        for t in m["teams"]:
            by_team[t["id"]].append(m)

    TEAMS_OUT.mkdir(parents=True, exist_ok=True)
    for old in TEAMS_OUT.glob("*.json"):
        old.unlink()  # teams can disappear if validation rules change
    index = []
    for tid, ms in by_team.items():
        team = build_team(tid, ms)
        (TEAMS_OUT / f"{tid}.json").write_text(json.dumps(team, separators=(",", ":")))
        index.append({**team["team"], "maps": team["sample"]["maps"], "series": team["sample"]["series"],
                      "first": team["sample"]["first"], "last": team["sample"]["last"],
                      "record": team["record"]})
    index.sort(key=lambda t: t["name"].lower())
    (TEAMS_OUT / "index.json").write_text(json.dumps(index, indent=1))
    build_refs()
    print(f"{len(maps)} maps -> {len(index)} teams written to {TEAMS_OUT} (aggregates, git-ignored)")
    for tid in ("79", "3429"):
        t = next((x for x in index if x["id"] == tid), None)
        if t:
            pool = json.loads((TEAMS_OUT / f"{tid}.json").read_text())["map_pool"]
            print(f"  {t['name']}: {t['maps']} maps / {t['series']} series, {t['record']['won']}-{t['record']['lost']} | "
                  + ", ".join(f"{p['map']} {p['played']}" for p in pool))


if __name__ == "__main__":
    main()
