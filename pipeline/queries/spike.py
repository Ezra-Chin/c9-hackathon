"""Spike tendencies per map (api.py /api/spike/{team}?patches=...&rt=..., rt = a round type or "bonus"): where a team plants, when, how often
they win after planting, and how they do on defense once the opponent has planted (retakes, defuses), each next
to the league baseline (every team on the same map, patches and round type; baseline.spike_rows).

Aggregates only: counts and rates, plant zones grouped by nearest callout (centres from fewer than 3 plants are
snapped to a coarse 5% grid, like stats.zones()), and a coarse 40x40 heatmap of plant spots.
"""
from __future__ import annotations

import statistics
from collections import Counter, defaultdict

from economy import BONUS_SQL
from geometry import MapInfo
from queries.baseline import SITES, VG, compare, patch_params
from queries.stats import HEATMAP_BINS, bins

PLANT_TIMING = [(0, 30, "0-30s"), (30, 50, "30-50s"), (50, 70, "50-70s"), (70, 10_000, "70s+")]
TOP_ZONES = 6
ROUND_TYPES = ("pistol", "eco", "force", "full")
FILTERS = (*ROUND_TYPES, "bonus")   # bonus: the team's round 3 / 15 after winning pistol + conversion


def _cell():
    return {"rounds": 0, "plants": 0, "won_after": 0, "sites": Counter(), "sites_won": Counter(), "plant_t": [],
            "defuses": 0}


def _add(into: dict, v: dict) -> None:
    for k in ("rounds", "plants", "won_after", "defuses"):
        into[k] += v[k]
    into["sites"].update(v["sites"])
    into["sites_won"].update(v.get("sites_won", {}))
    into["plant_t"].extend(v["plant_t"])


def _timing(ts: list[float]) -> list[int]:
    return [sum(1 for t in ts if lo <= t < hi) for lo, hi, _ in PLANT_TIMING]


def _rate(k: int, n: int, bk: int, bn: int) -> dict:
    c = compare(k, n, bk, bn)
    return {key: c[key] for key in ("k", "n", "pct", "league_pct", "league_n", "diff", "ci", "conf")}


def team_spike(con, tid: str, patches, rt: str | None, league_spike: dict, maps_ref: dict[str, MapInfo],
               league_bonus: dict | None = None) -> dict:
    """{maps: {map: {attack: {...}, defense: {...}}}, settings} for one team (see the module docstring).
    rt "bonus" reads league_bonus (baseline spike_bonus) instead of league_spike.

    round_counts = {map: {all, pistol, eco, force, full, bonus: this team's rounds there, attack + defense}}, the
    same whatever rt is (sample sizes for the round type buttons); "bonus" repeats rounds already under their type,
    and "all" also holds rounds without a buy snapshot."""
    round_counts: dict = defaultdict(lambda: dict.fromkeys(("all", *FILTERS), 0))
    for src, is_bonus in ((league_spike, False), (league_bonus or {}, True)):
        for (mk, t, _side, r), v in src.items():
            if t != tid:
                continue
            if is_bonus:
                round_counts[mk]["bonus"] += v["rounds"]
                continue
            round_counts[mk]["all"] += v["rounds"]
            if r in ROUND_TYPES:
                round_counts[mk][r] += v["rounds"]
    if rt == "bonus":
        league_spike = league_bonus or {}
    ok_rt = (lambda r: True) if not rt else (lambda r: r == rt)  # noqa: E731
    team = defaultdict(lambda: {"attacker": _cell(), "defender": _cell()})
    league = defaultdict(lambda: {"attacker": _cell(), "defender": _cell()})
    for (mk, t, side, r), v in league_spike.items():
        if not ok_rt(r):
            continue
        _add(league[mk][side], v)
        if t == tid:
            _add(team[mk][side], v)

    # where this team planted (aggregated per callout + coarse heatmap)
    spots = defaultdict(list)
    for mk, x, y, won in con.execute(f"""
            WITH {VG}
            SELECT vg.map, s.x, s.y, tr.won
            FROM spike_events s JOIN vg USING (game_id) JOIN rounds r USING (game_id, round_number)
            JOIN team_rounds tr ON tr.game_id = s.game_id AND tr.round_number = s.round_number AND tr.team_id = s.team_id
            WHERE s.event = 'plant' AND s.team_id = $tid AND r.counted AND s.x IS NOT NULL
              AND ($rt IS NULL OR tr.round_type = $rt
                   OR ($rt = 'bonus' AND (s.game_id, s.round_number, s.team_id) IN (SELECT * FROM {BONUS_SQL} bn)))""",
            {**patch_params(patches), "tid": tid, "rt": rt}).fetchall():
        mp = maps_ref.get(mk)
        if mp:
            u, v = mp.to_minimap(x, y)
            spots[mk].append((mp.callout(x, y), (u, v), bool(won)))

    maps_out = {}
    for mk, sides in sorted(team.items()):
        a, d = sides["attacker"], sides["defender"]
        la, ld = league[mk]["attacker"], league[mk]["defender"]
        if not a["rounds"] and not d["rounds"]:
            continue
        a_sites = sum(a["sites"].values())
        la_sites = sum(la["sites"].values())
        site_list = [s for s in SITES if la["sites"].get(s) or a["sites"].get(s)]
        zones = defaultdict(list)
        for at, xy, won in spots.get(mk, []):
            zones[at].append((xy, won))
        zone_rows = []
        for at, xs in sorted(zones.items(), key=lambda kv: -len(kv[1]))[:TOP_ZONES]:
            step = 0.05 if len(xs) < 3 else 0.01     # licence rule: no near-raw positions
            snap = lambda val: round(round(val / step) * step, 4)  # noqa: E731
            zone_rows.append({"zone": at, "count": len(xs), "pct": round(100 * len(xs) / len(spots[mk]), 1),
                              "won": sum(1 for _, w in xs if w),
                              "x": snap(statistics.fmean(p[0][0] for p in xs)),
                              "y": snap(statistics.fmean(p[0][1] for p in xs))})
        lt = la["plant_t"]
        maps_out[mk] = {
            "attack": {
                "rounds": a["rounds"], "plants": a["plants"],
                "plant_rate": _rate(a["plants"], a["rounds"], la["plants"], la["rounds"]),
                "sites": [{"site": s, **_rate(a["sites"].get(s, 0), a_sites, la["sites"].get(s, 0), la_sites),
                           # post-plant win % after planting on this site, vs every team's plants on it
                           "won": _rate(a["sites_won"].get(s, 0), a["sites"].get(s, 0), la["sites_won"].get(s, 0),
                                        la["sites"].get(s, 0))}
                          for s in site_list],
                "post_plant": _rate(a["won_after"], a["plants"], la["won_after"], la["plants"]),
                "time": {"median": round(statistics.median(a["plant_t"]), 1) if a["plant_t"] else None,
                         "league_median": round(statistics.median(lt), 1) if lt else None,
                         "buckets": [{"label": lab, "n": n, "league": ln} for (_, _, lab), n, ln in
                                     zip(PLANT_TIMING, _timing(a["plant_t"]), _timing(lt))]},
                "zones": zone_rows,
                "heatmap": bins([list(xy) for _, xy, _ in spots.get(mk, [])]),
            },
            "defense": {
                "rounds": d["rounds"], "opp_plants": d["plants"],
                "opp_plant_rate": _rate(d["plants"], d["rounds"], ld["plants"], ld["rounds"]),
                "sites": [{"site": s, **_rate(d["sites"].get(s, 0), sum(d["sites"].values()), ld["sites"].get(s, 0),
                                               sum(ld["sites"].values())),
                           # retake win % when the opponent planted on this site, vs every defending team
                           "won": _rate(d["sites_won"].get(s, 0), d["sites"].get(s, 0), ld["sites_won"].get(s, 0),
                                        ld["sites"].get(s, 0))} for s in site_list],
                "retake": _rate(d["won_after"], d["plants"], ld["won_after"], ld["plants"]),
                "defuses": _rate(d["defuses"], d["plants"], ld["defuses"], ld["plants"]),
            },
        }
    return {"team": tid, "patches": patches, "round_type": rt, "maps": maps_out,
            "round_counts": {mk: round_counts[mk] for mk in sorted(round_counts)},
            "settings": {"heatmap_bins": HEATMAP_BINS, "plant_timing": [lab for *_, lab in PLANT_TIMING],
                         "round_types": list(ROUND_TYPES), "filters": list(FILTERS)}}
