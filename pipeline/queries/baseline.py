"""League baselines: the same counts for EVERY team, so a team's number can be compared with the rest of the data.

Everything here is a read-only SQL pass over the DuckDB database (no schema change), filtered by the same patch
selection as the team page (`patches=None` = every patch). The API caches one result per patch selection
(league_counts), and every team's insights / spike numbers read from it.

    league_counts(con, patches)  per map x team x side counts: rounds / won, first kills, gun kills and hold rounds,
                                 spike plants (site, time, post-plant result), retakes, defuses
    wilson(k, n)                 95% Wilson score interval for k of n
    binom_p(k, n, p0)            two-sided exact binomial test: how surprising k of n is if the true rate were p0
    confidence(p, n)             'high' | 'medium' | 'low' | None (too weak to show), see CONF_RULES

Definitions (also in docs/methodology.md):
    league baseline   the same rate over every team's rounds on the same map / side (and patches), this team included
    site of a plant   the nearest A / B / C callout to where the spike was planted (valorant-api.com callouts)
"""
from __future__ import annotations

import math
from collections import defaultdict

from economy import BONUS_SQL
from geometry import MapInfo

# A claim is shown only if it is both surprising (p) and rests on enough events (n).
#   (label, max p-value, min sample)
CONF_RULES = [("high", 0.001, 30), ("medium", 0.01, 20), ("low", 0.05, 15)]

SITES = ("A", "B", "C")


# ---------------------------------------------------------------- statistics

def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """95% Wilson score interval (0-1) for k successes in n tries; (0, 1) when n = 0."""
    if n <= 0:
        return 0.0, 1.0
    p = k / n
    den = 1 + z * z / n
    mid = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return max(0.0, mid - half), min(1.0, mid + half)


def _log_pmf(k: int, n: int, p: float) -> float:
    if p <= 0:
        return 0.0 if k == 0 else -math.inf
    if p >= 1:
        return 0.0 if k == n else -math.inf
    return (math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1)
            + k * math.log(p) + (n - k) * math.log1p(-p))


def binom_p(k: int, n: int, p0: float) -> float:
    """Two-sided exact binomial test (the same rule as scipy.stats.binomtest): the probability of a result at least
    as unlikely as k of n if the true rate were p0."""
    if n <= 0:
        return 1.0
    p0 = min(max(p0, 1e-9), 1 - 1e-9)
    ref = _log_pmf(k, n, p0) + 1e-7          # relative tolerance, like scipy
    total = 0.0
    for i in range(n + 1):
        lp = _log_pmf(i, n, p0)
        if lp <= ref:
            total += math.exp(lp)
    return min(1.0, total)


def confidence(p: float, n: int) -> str | None:
    for label, max_p, min_n in CONF_RULES:
        if p < max_p and n >= min_n:
            return label
    return None


def compare(k: int, n: int, base_k: int, base_n: int) -> dict:
    """Team k of n vs the league's base_k of base_n: rates, Wilson interval, p-value and confidence label.
    The baseline is the league INCLUDING this team (it is a small part of it)."""
    p0 = base_k / base_n if base_n else 0.5
    pv = binom_p(k, n, p0)
    lo, hi = wilson(k, n)
    return {"k": k, "n": n, "pct": round(100 * k / n, 1) if n else None,
            "league_pct": round(100 * p0, 1), "league_n": base_n,
            "diff": round(100 * (k / n - p0), 1) if n else 0.0,
            "ci": [round(100 * lo, 1), round(100 * hi, 1)], "p": pv, "conf": confidence(pv, n)}


# ---------------------------------------------------------------- SQL pieces

def patch_params(patches: list[str] | None) -> dict:
    return {"all_patches": patches is None, "patches": list(patches or [])}


# valid maps on the chosen patches ("?" = GRID didn't say)
VG = """vg AS (SELECT game_id, map FROM games
              WHERE valid AND ($all_patches OR list_contains($patches, coalesce(patch, '?'))))"""


def callouts_cte(maps_ref: dict[str, MapInfo], sites_only: bool = False) -> str:
    """co(map, name, region, x, y): every callout in game units, as an inline VALUES table."""
    rows = []
    for key, mp in sorted(maps_ref.items()):
        for c in mp.callouts:
            if sites_only and c["region"] not in SITES:
                continue
            esc = lambda s: s.replace("'", "''")  # noqa: E731
            rows.append(f"('{key}', '{esc(c['name'])}', '{esc(c['region'])}', {c['x']}, {c['y']})")
    return f"co(map, name, region, x, y) AS (VALUES {', '.join(rows)})"


# ---------------------------------------------------------------- league counts

def league_counts(con, patches: list[str] | None, maps_ref: dict[str, MapInfo], guns: list[str]) -> dict:
    """Per (map, team, side) counts for every team on the chosen patches. Shape:

        sides  {(map, team, side): [rounds, won]}
        fk     {(map, team, side): [rounds with a first kill, first kills by this team]}
        pistol {(map, team, side): [pistol rounds, won]}
        maps   {team: valid maps played}
        guns   {(gun, map, team, side): [kills, team rounds, rounds the gun was held]}
        spike  {(map, team, side, round type): {...}} see spike_rows()
        spike_bonus  the same for the team's bonus rounds only (map, team, side, "bonus"); those rounds are also
               in `spike` under their own round type, so never add the two up
    """
    params = patch_params(patches)
    out: dict = {"sides": {}, "fk": {}, "guns": {}}

    for mk, tid, side, n, w in con.execute(f"""
            WITH {VG}
            SELECT vg.map, tr.team_id, tr.side, count(*), count(*) FILTER (WHERE tr.won)
            FROM team_rounds tr JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
            WHERE r.counted AND tr.side IS NOT NULL GROUP BY ALL""", params).fetchall():
        out["sides"][(mk, tid, side)] = [n, w]

    # first kill of each round (between two rostered players), the same rule as stats.py
    for mk, tid, side, n, fk in con.execute(f"""
            WITH {VG},
            k AS (SELECT k.game_id, k.round_number, k.killer_team_id,
                         row_number() OVER (PARTITION BY k.game_id, k.round_number ORDER BY k.occurred_at, k.kill_no) AS i
                  FROM kills k JOIN vg USING (game_id)
                  WHERE NOT k.team_kill AND k.killer_team_id IS NOT NULL AND k.victim_team_id IS NOT NULL)
            SELECT vg.map, tr.team_id, tr.side, count(*), count(*) FILTER (WHERE k.killer_team_id = tr.team_id)
            FROM team_rounds tr JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
            JOIN k ON k.game_id = tr.game_id AND k.round_number = tr.round_number AND k.i = 1
            WHERE r.counted AND tr.side IS NOT NULL GROUP BY ALL""", params).fetchall():
        out["fk"][(mk, tid, side)] = [n, fk]

    # pistol rounds (rounds 1 and 13: economy.py's round type), won / played per side
    out["pistol"] = {}
    for mk, tid, side, n, w in con.execute(f"""
            WITH {VG}
            SELECT vg.map, tr.team_id, tr.side, count(*), count(*) FILTER (WHERE tr.won)
            FROM team_rounds tr JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
            WHERE r.counted AND tr.side IS NOT NULL AND tr.round_type = 'pistol' GROUP BY ALL""", params).fetchall():
        out["pistol"][(mk, tid, side)] = [n, w]

    # maps played per team (for "· 45 maps" on findings)
    out["maps"] = dict(con.execute(f"""
            WITH {VG}
            SELECT gt.team_id, count(DISTINCT gt.game_id) FROM game_teams gt JOIN vg USING (game_id)
            GROUP BY ALL""", params).fetchall())

    gun_list = list(guns)
    kills = defaultdict(int)
    for gun, mk, tid, side, n in con.execute(f"""
            WITH {VG}
            SELECT k.weapon, vg.map, k.killer_team_id, tr.side, count(*)
            FROM kills k JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
            JOIN team_rounds tr ON tr.game_id = k.game_id AND tr.round_number = k.round_number
                               AND tr.team_id = k.killer_team_id
            WHERE r.counted AND NOT k.team_kill AND k.killer_team_id IS NOT NULL AND k.victim_team_id IS NOT NULL
              AND list_contains($guns, k.weapon)
            GROUP BY ALL""", {**params, "guns": gun_list}).fetchall():
        kills[(gun, mk, tid, side)] = n
    held_sql = ", ".join(f"count(*) FILTER (WHERE h_{i})" for i in range(len(gun_list)))
    bool_sql = ", ".join(f"bool_or(list_contains(pr.guns, '{g}')) AS h_{i}" for i, g in enumerate(gun_list))
    for row in con.execute(f"""
            WITH {VG},
            tr AS (SELECT vg.map, pr.game_id, pr.round_number, pr.team_id, {bool_sql}
                   FROM player_rounds pr JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
                   WHERE r.counted GROUP BY ALL)
            SELECT tr.map, tr.team_id, t.side, count(*), {held_sql}
            FROM tr JOIN team_rounds t USING (game_id, round_number, team_id)
            WHERE t.side IS NOT NULL GROUP BY ALL""", params).fetchall():
        mk, tid, side, n, *held = row
        for g, h in zip(gun_list, held):
            out["guns"][(g, mk, tid, side)] = [kills.get((g, mk, tid, side), 0), n, h]
    out["spike"], out["spike_bonus"] = spike_rows(con, params, maps_ref)
    return out


def spike_rows(con, params: dict, maps_ref: dict[str, MapInfo]) -> tuple[dict, dict]:
    """Spike counts per (map, team, side, team's round type), and the same per (map, team, side, "bonus") for the
    team's bonus rounds (economy.BONUS_SQL):

        attacker: rounds, plants, sites {A|B|C: plants}, won_after (post-plant wins), sites_won {A|B|C: post-plant
                  wins}, plant_t (list of plant times, s)
        defender: rounds, plants (the opponent's), sites {..: opponent plants}, won_after (retakes won: won after
                  the opponent planted), sites_won {..: retakes won per site}, defuses (by this team)
    """
    out: dict = {}
    bonus_out: dict = {}

    def cell(key, into=out):
        return into.setdefault(key, {"rounds": 0, "plants": 0, "sites": defaultdict(int), "won_after": 0,
                                    "sites_won": defaultdict(int), "plant_t": [], "defuses": 0})

    for mk, tid, side, rt, won, planted, site, t, defused_by, bonus in con.execute(f"""
            WITH {VG}, {callouts_cte(maps_ref, sites_only=True)},
            p AS (SELECT s.game_id, s.round_number, s.team_id, s.round_time_s, vg.map,
                         arg_min(co.region, (co.x - s.x) ^ 2 + (co.y - s.y) ^ 2) AS site
                  FROM spike_events s JOIN vg USING (game_id) JOIN co ON co.map = vg.map
                  WHERE s.event = 'plant' AND s.x IS NOT NULL GROUP BY ALL),
            d AS (SELECT game_id, round_number, any_value(team_id) AS team_id FROM spike_events
                  WHERE event = 'defuse' GROUP BY ALL)
            SELECT vg.map, tr.team_id, tr.side, coalesce(tr.round_type, '?'), tr.won,
                   p.team_id IS NOT NULL, p.site, p.round_time_s, d.team_id, bn.team_id IS NOT NULL
            FROM team_rounds tr JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
            LEFT JOIN p ON p.game_id = tr.game_id AND p.round_number = tr.round_number
            LEFT JOIN d ON d.game_id = tr.game_id AND d.round_number = tr.round_number
            LEFT JOIN {BONUS_SQL} bn ON bn.game_id = tr.game_id AND bn.round_number = tr.round_number
                                    AND bn.team_id = tr.team_id
            WHERE r.counted AND tr.side IS NOT NULL""", params).fetchall():
        for c in ([cell((mk, tid, side, rt)), cell((mk, tid, side, "bonus"), bonus_out)] if bonus
                  else [cell((mk, tid, side, rt))]):
            c["rounds"] += 1
            if not planted:
                continue
            c["plants"] += 1                      # attacker: their plants; defender: the opponent's plants
            if site:
                c["sites"][site] += 1
                c["sites_won"][site] += bool(won)  # the same, per site
            c["won_after"] += bool(won)           # attacker: post-plant win; defender: retake win
            if side == "attacker" and t is not None:
                c["plant_t"].append(t)
            if side == "defender" and defused_by == tid:
                c["defuses"] += 1
    return out, bonus_out
