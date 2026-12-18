"""One player's profile: every gun, how they open rounds, and every agent they played, computed live (api.py).

    /api/player/{teamId}/{playerId}?patches=12.07,12.08   (aggregates only: counts and rates)
        player    id, name, team, maps, rounds, main agent
        agents    per agent: maps, maps won, rounds, rounds won, K / D, ADR, win rates
        guns      one row per weapon id they got a kill with or held when the buy phase ended (every gun, not only
                  the Weapons tab's): kills, share of their kills, rounds held at buy end, rounds it was their
                  main gun (priciest gun held) + kills per such round, first kills with it; type = GUN_TYPES (abilities, melee
                  and unknown weapons are grouped as "other")
        types     the same per gun type (Rifles, Snipers, ...), in TYPE_ORDER
        opening   first kills / deaths (= the round's first kill), net, FK % of rounds, per side, guns of the first
                  kills, per map

Reads the same tables as stats.py (kills, player_rounds: damage + guns held at buy end), only counted rounds of valid
maps. The patch filter is applied to the team's maps before anything is counted, so every number follows it.
"""
from __future__ import annotations

from collections import Counter, defaultdict

from economy import PRICES
from queries.stats import pct, per

# GRID's weapon ids (kill events and inventory items) by type. Anything else in a kill (ultimates, abilities,
# melee, unknown) is "other".
GUN_TYPES = {
    "vandal": "rifle", "phantom": "rifle", "bulldog": "rifle", "guardian": "rifle",
    "operator": "sniper", "outlaw": "sniper", "marshal": "sniper",
    "spectre": "smg", "stinger": "smg",
    "judge": "shotgun", "bucky": "shotgun",
    "odin": "heavy", "ares": "heavy",
    "classic": "pistol", "ghost": "pistol", "sheriff": "pistol", "frenzy": "pistol", "shorty": "pistol",
    "bandit": "pistol",
}
TYPE_ORDER = ["rifle", "sniper", "smg", "shotgun", "heavy", "pistol", "other"]
TYPE_LABELS = {"rifle": "Rifles", "sniper": "Snipers", "smg": "SMGs", "shotgun": "Shotguns", "heavy": "Heavy",
               "pistol": "Pistols", "other": "Abilities & other"}
SIDES = ("attacker", "defender")
# Kills per main-gun round is left out (None) below this many rounds, or when most kills with the gun came in other
# rounds (carried as a sidearm next to a primary, or picked up mid-round).
MIN_MAIN_ROUNDS = 5


def gun_type(w: str | None) -> str:
    return GUN_TYPES.get(w or "", "other")


def main_gun(held) -> str | None:
    """The gun they'd fight with: the priciest known gun held at buy end (any primary beats any sidearm)."""
    guns = [g for g in held if g in GUN_TYPES]
    return max(guns, key=lambda g: (PRICES.get(g, 0), g)) if guns else None


# ---------------------------------------------------------------- reading the database

def load_rounds(con, maps: list[dict], player_id: str) -> tuple[dict, dict]:
    """(kills, player rows) for the given maps:
    kills = {(game id, round): [(killer, victim, weapon), ...]} between rostered players, no team kills, by time;
    rows  = {(game id, round): (damage, [guns held when the buy phase ended])} for this player."""
    gids = [m["game_id"] for m in maps]
    kills: dict[tuple, list] = defaultdict(list)
    if not gids:
        return kills, {}
    for gid, n, k, v, w in con.execute("""
            SELECT k.game_id, k.round_number, killer_id, victim_id, weapon
            FROM kills k JOIN rounds r USING (game_id, round_number) JOIN games g USING (game_id)
            WHERE g.valid AND r.counted AND k.killer_team_id IS NOT NULL AND k.victim_team_id IS NOT NULL
              AND NOT coalesce(k.team_kill, false) AND k.game_id IN (SELECT unnest($1))
            ORDER BY k.game_id, k.round_number, k.occurred_at, k.kill_no""", [gids]).fetchall():
        kills[(gid, n)].append((k, v, w))
    rows = {}
    for gid, n, damage, guns in con.execute("""
            SELECT pr.game_id, pr.round_number, pr.damage, pr.guns
            FROM player_rounds pr JOIN rounds r USING (game_id, round_number) JOIN games g USING (game_id)
            WHERE g.valid AND r.counted AND pr.player_id = $2 AND pr.game_id IN (SELECT unnest($1))""",
            [gids, player_id]).fetchall():
        rows[(gid, n)] = (damage or 0, list(guns or []))
    return kills, rows


# ---------------------------------------------------------------- one player

def build_player(team_id: str, team_name: str, player_id: str, maps: list[dict], kills: dict, rows: dict) -> dict | None:
    """The profile over `maps` (this team's valid maps, already patch-filtered); None if the player isn't in any."""
    name = None
    n_maps = n_rounds = 0
    K = D = DMG = 0
    A: dict[str, dict] = {}
    G = defaultdict(lambda: {"kills": 0, "held": 0, "held_kills": 0, "main": 0, "main_kills": 0, "fk": 0})
    opening = {s: {"rounds": 0, "fk": 0, "fd": 0, "won_after_fk": 0, "won_after_fd": 0} for s in SIDES}
    fk_guns = Counter()
    by_map: dict[str, dict] = {}

    for m in sorted(maps, key=lambda m: m["date"]):
        mine = next((t for t in m["teams"] if t["id"] == team_id), None)
        me = next((p for p in (mine or {}).get("players", []) if p["id"] == player_id), None)
        if me is None or not m.get("round_log"):
            continue
        name = me["name"]
        agent = me.get("agent") or "?"
        n_maps += 1
        a = A.setdefault(agent, {"agent": agent, "maps": 0, "maps_won": 0, "rounds": 0, "rounds_won": 0,
                                 "k": 0, "d": 0, "dmg": 0, "fk": 0, "fd": 0})
        a["maps"] += 1
        a["maps_won"] += m.get("winner") == team_id
        bm = by_map.setdefault(m["map"], {"map": m["map"], "maps": 0, "rounds": 0, "fk": 0, "fd": 0})
        bm["maps"] += 1
        for n, winner, sides in m["round_log"]:
            side = (sides or {}).get(team_id)
            won = winner == team_id
            n_rounds += 1
            a["rounds"] += 1
            a["rounds_won"] += won
            bm["rounds"] += 1
            if side in opening:
                opening[side]["rounds"] += 1
            dmg, held = rows.get((m["game_id"], n), (0, []))
            DMG += dmg
            a["dmg"] += dmg
            held = set(held)
            for g in held:
                G[g]["held"] += 1
            main = main_gun(held)
            if main:
                G[main]["main"] += 1
            rk = kills.get((m["game_id"], n), [])
            for k, v, w in rk:
                w = w or "unknown"
                if k == player_id:
                    K += 1
                    a["k"] += 1
                    G[w]["kills"] += 1
                    if w in held:
                        G[w]["held_kills"] += 1
                    if w == main:
                        G[w]["main_kills"] += 1
                if v == player_id:
                    D += 1
                    a["d"] += 1
            if rk:
                k, v, w = rk[0]
                if k == player_id:
                    a["fk"] += 1
                    bm["fk"] += 1
                    G[w or "unknown"]["fk"] += 1
                    fk_guns[w or "unknown"] += 1
                    if side in opening:
                        opening[side]["fk"] += 1
                        opening[side]["won_after_fk"] += won
                elif v == player_id:
                    a["fd"] += 1
                    bm["fd"] += 1
                    if side in opening:
                        opening[side]["fd"] += 1
                        opening[side]["won_after_fd"] += won

    if name is None:
        return None

    agents = sorted(({
        **a, "kd": per(a["k"], a["d"]), "adr": per(a["dmg"], a["rounds"], 1),
        "map_win_pct": pct(a["maps_won"], a["maps"]), "round_win_pct": pct(a["rounds_won"], a["rounds"]),
    } for a in A.values()), key=lambda a: (-a["maps"], -a["rounds"]))

    guns = sorted(({
        "gun": g, "type": gun_type(g), "kills": e["kills"], "kills_pct": pct(e["kills"], K),
        "held_rounds": e["held"], "held_pct": pct(e["held"], n_rounds),
        "held_kills": e["held_kills"], "kpr_held": per(e["held_kills"], e["held"]),
        "main_rounds": e["main"], "main_kills": e["main_kills"],
        "kpr_main": per(e["main_kills"], e["main"])
        if e["main"] >= MIN_MAIN_ROUNDS and 2 * e["main_kills"] >= e["kills"] else None,
        "fk": e["fk"],
    } for g, e in G.items() if e["kills"] or e["held"]), key=lambda r: (-r["kills"], -r["held_rounds"], r["gun"]))

    types = []
    for t in TYPE_ORDER:
        rs = [r for r in guns if r["type"] == t]
        if rs:
            k = sum(r["kills"] for r in rs)
            types.append({"type": t, "label": TYPE_LABELS[t], "kills": k, "kills_pct": pct(k, K),
                          "fk": sum(r["fk"] for r in rs), "guns": [r["gun"] for r in rs]})

    fk = sum(o["fk"] for o in opening.values())
    fd = sum(o["fd"] for o in opening.values())
    return {
        "player": {"id": player_id, "name": name, "team": {"id": team_id, "name": team_name},
                   "maps": n_maps, "rounds": n_rounds, "main_agent": agents[0]["agent"] if agents else None,
                   "k": K, "d": D, "kd": per(K, D), "adr": per(DMG, n_rounds, 1)},
        "agents": agents,
        "guns": guns,
        "types": types,
        "opening": {
            "fk": fk, "fd": fd, "net": fk - fd, "rounds": n_rounds,
            "fk_pct": pct(fk, n_rounds), "fd_pct": pct(fd, n_rounds),
            "by_side": {s: {**o, "net": o["fk"] - o["fd"], "fk_pct": pct(o["fk"], o["rounds"]),
                            "fd_pct": pct(o["fd"], o["rounds"]),
                            "won_after_fk_pct": pct(o["won_after_fk"], o["fk"]),
                            "won_after_fd_pct": pct(o["won_after_fd"], o["fd"])} for s, o in opening.items()},
            "guns": [{"gun": g, "type": gun_type(g), "fk": n, "pct": pct(n, fk)} for g, n in fk_guns.most_common()],
            "by_map": sorted(({**b, "net": b["fk"] - b["fd"], "fk_pct": pct(b["fk"], b["rounds"]),
                               "fd_pct": pct(b["fd"], b["rounds"])} for b in by_map.values()),
                             key=lambda b: (-b["maps"], b["map"])),
        },
        "notes": {
            "guns": "Held = the gun was in their inventory when the buy phase ended (no \"bought\" events exist). "
                    "Main gun = the priciest gun held then (a sidearm only counts when they had no primary). "
                    "Kills per main-gun round = kills with it in rounds it was their main gun; left out under "
                    f"{MIN_MAIN_ROUNDS} such rounds or when most of its kills came in other rounds (as a sidearm, or "
                    "picked up mid-round).",
            "opening": "First kill / death = the round's first kill (team kills left out).",
        },
    }


def player_profile(con, team_id: str, team_name: str, player_id: str, maps: list[dict],
                   patches: tuple[str, ...] | None = None) -> dict | None:
    """The profile from the database; patches = only maps on those patches (None = all, "?" = unknown patch)."""
    if patches is not None:
        maps = [m for m in maps if (m.get("patch") or "?") in patches]
    mine = [m for m in maps if any(p["id"] == player_id for t in m["teams"] if t["id"] == team_id
                                   for p in t["players"])]
    kills, rows = load_rounds(con, mine, player_id)
    out = build_player(team_id, team_name, player_id, mine, kills, rows)
    if out is not None:
        out["patches"] = list(patches) if patches is not None else None
    return out
