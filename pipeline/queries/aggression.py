"""Aggressive vs passive kills for the Weapons tab (Operator and every other gun in stats.WEAPONS).

How far forward a shooter stood is measured between the two spawns (valorant-api.com's "Attacker Side Spawn" and
"Defender Side Spawn" callouts, game units):

    forward = distance from OWN spawn / (distance from own spawn + distance from the enemy spawn)
              0 = standing in their own spawn, 1 = standing in the enemy spawn

A kill is AGGRESSIVE when the shooter stood further forward than the league's median kill with the same gun on
the same map and side (every team, every patch in the database), PASSIVE otherwise. So across the league half of
the kills are aggressive by construction, and a team's share says how much further up (or back) they play
than everyone else. Kills without a position, or on a map without spawn callouts, are "unknown".

league_weapon_profile(con, maps_ref, guns) gives the medians plus a small league profile per (gun, map, side):
kills, kills per timing bucket (stats.OP_TIMING), for the "vs league" numbers on the page.
"""
from __future__ import annotations

import math
import statistics
from collections import defaultdict

from geometry import MapInfo

ATK_SPAWN, DEF_SPAWN = "Attacker Side Spawn", "Defender Side Spawn"


def spawns(mp: MapInfo) -> tuple[tuple[float, float], tuple[float, float]] | None:
    by = {c["name"]: (c["x"], c["y"]) for c in mp.callouts}
    return (by[ATK_SPAWN], by[DEF_SPAWN]) if ATK_SPAWN in by and DEF_SPAWN in by else None


def attack_progress(mp: MapInfo | None, gx: float | None, gy: float | None) -> float | None:
    """0 = attacker spawn ... 1 = defender spawn (a defender's \"forward\" is 1 - this)."""
    if mp is None or gx is None or gy is None:
        return None
    sp = spawns(mp)
    if not sp:
        return None
    da, dd = math.dist(sp[0], (gx, gy)), math.dist(sp[1], (gx, gy))
    return round(da / (da + dd), 4) if da + dd else None


def forward(side: str, attack_prog: float | None) -> float | None:
    if attack_prog is None:
        return None
    return attack_prog if side == "attacker" else 1 - attack_prog


def league_weapon_profile(con, maps_ref: dict[str, MapInfo], guns: list[str], timing: list[tuple]) -> dict:
    """{(gun, map, side): {"median": forward median, "kills": n, "timing": [n per timing bucket]}} over every valid
    map and team (all patches)."""
    fwd = defaultdict(list)
    tim = defaultdict(lambda: [0] * len(timing))
    for gun, mk, side, t, kx, ky in con.execute("""
            SELECT k.weapon, g.map, tr.side, k.round_time_s, k.killer_x, k.killer_y
            FROM kills k JOIN rounds r USING (game_id, round_number) JOIN games g USING (game_id)
            JOIN team_rounds tr ON tr.game_id = k.game_id AND tr.round_number = k.round_number
                               AND tr.team_id = k.killer_team_id
            WHERE g.valid AND r.counted AND NOT k.team_kill AND k.killer_team_id IS NOT NULL
              AND k.victim_team_id IS NOT NULL AND list_contains($1, k.weapon) AND tr.side IS NOT NULL""",
            [list(guns)]).fetchall():
        key = (gun, mk, side)
        if t is not None:
            tim[key][next((i for i, (_, hi, _) in enumerate(timing) if t < hi), len(timing) - 1)] += 1
        f = forward(side, attack_progress(maps_ref.get(mk), kx, ky))
        if f is not None:
            fwd[key].append(f)
    return {key: {"median": round(statistics.median(fwd[key]), 4) if fwd.get(key) else None,
                  "kills": sum(tim[key]), "timing": tim[key]} for key in set(fwd) | set(tim)}


def aggressive_flag(profile: dict, gun: str, mk: str, side: str, attack_prog: float | None) -> int:
    """1 = aggressive, 0 = passive, -1 = unknown (no position / no spawns / no league median)."""
    med = (profile.get((gun, mk, side)) or {}).get("median")
    f = forward(side, attack_prog)
    if med is None or f is None:
        return -1
    return int(f > med)
