"""Key findings: a team's strongest data-backed habits, each compared with the league baseline (api.py
/api/insights/{team}?patches=...).

Every finding is a rate "k of n" for the team next to the same rate for every team in the data (same map / side /
agent / patches; see baseline.py), with a two-sided exact binomial test against that baseline. A finding is only
kept when it is clearly different from the league (|difference| >= MIN_DIFF_PTS) AND the test says it is unlikely
to be chance (confidence 'high' / 'medium' / 'low', see baseline.CONF_RULES). They are ranked by evidence strength:
how surprising the number is (-log10 p, capped) weighted by how big the difference is, so a big gap on a big sample
comes first and "2-1 on Fracture" never leads.

Kinds of finding (each has the numbers, a headline and an evidence line, and a link to the tab with the detail):
    gun_side      share of a gun's kills on defense            ("Op is a defense-only weapon: 55 of 55 ...")
    gun_hold      rounds the team holds a gun, per side        ("buy the Op in 30% of defense rounds vs 18%")
    util_setup    a sentinel's setup in one part of the map, as a share of ROUNDS (not casts)
    plant_site    where they plant on a map (site share of their plants)
    post_plant    round win % after planting, per map
    retake        round win % after the opponent plants, per map
    first_contact first-kill share per map and side
    map_side      attack / defense round win % per map
    pistol        pistol round win %
"""
from __future__ import annotations

import math
from collections import Counter, defaultdict

from queries.baseline import CONF_RULES, SITES, VG, callouts_cte, compare, patch_params

MIN_DIFF_PTS = 6         # smaller gaps are not worth a coach's time, however big the sample
MIN_N = {"gun_side": 15, "gun_hold": 40, "util_setup": 20, "plant_site": 20, "post_plant": 20, "retake": 20,
         "first_contact": 40, "map_side": 48, "pistol": 20}
TOP = 12                 # findings returned
HERO = 3                 # shown big at the top of the Overview (one per kind)
GUN_WORD = {"operator": "Op"}
SIDE_WORD = {"attacker": "attack", "defender": "defense"}
CONF_RANK = {"high": 0, "medium": 1, "low": 2}


def pct_s(x: float | None) -> str:
    return "–" if x is None else f"{x:.0f}%"


def strength(c: dict) -> float:
    """Evidence strength used for ranking: surprise (-log10 p, capped at 12) x size of the gap."""
    surprise = min(12.0, -math.log10(max(c["p"], 1e-300)))
    return round(surprise * (0.5 + abs(c["diff"]) / 20), 2)


def finding(kind: str, c: dict, head: str, evidence: str, link: dict, key: str, **extra) -> dict | None:
    if c["n"] < MIN_N[kind] or c["conf"] is None or abs(c["diff"]) < MIN_DIFF_PTS:
        return None
    return {"kind": kind, "key": key, "head": head, "evidence": evidence, "link": link,
            "stat": {k: c[k] for k in ("k", "n", "pct", "league_pct", "league_n", "diff", "ci", "conf")},
            "p": float(f"{c['p']:.3g}"), "strength": strength(c), **extra}


def _sum(rows: dict, pred) -> list[int]:
    tot = None
    for key, v in rows.items():
        if pred(key):
            tot = list(v) if tot is None else [a + b for a, b in zip(tot, v)]
    return tot or [0, 0, 0]


# ---------------------------------------------------------------- team-only lookups (names)

def gun_players(con, tid: str, gun: str, patches) -> list[tuple[str, int, int]]:
    """[(player name, kills, first kills)] with this gun for the team, most kills first."""
    return con.execute(f"""
        WITH {VG}
        SELECT any_value(p.name), count(*), count(*) FILTER (WHERE k.first_blood)
        FROM kills k JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
        LEFT JOIN players p ON p.player_id = k.killer_id
        WHERE r.counted AND NOT k.team_kill AND k.victim_team_id IS NOT NULL AND k.killer_team_id = $tid
          AND k.weapon = $gun
        GROUP BY k.killer_id ORDER BY 2 DESC""", {**patch_params(patches), "tid": tid, "gun": gun}).fetchall()


def agent_players(con, tid: str, patches) -> dict[tuple[str, str], str]:
    """{(map, agent): the player who played it most for this team}."""
    c: dict = defaultdict(Counter)
    for mk, agent, name, n in con.execute(f"""
            WITH {VG}
            SELECT vg.map, gp.agent, gp.player_name, count(*) FROM game_players gp JOIN vg USING (game_id)
            WHERE gp.team_id = $tid AND gp.agent IS NOT NULL GROUP BY ALL""",
            {**patch_params(patches), "tid": tid}).fetchall():
        c[(mk, agent)][name] += n
    return {k: v.most_common(1)[0][0] for k, v in c.items()}


# ---------------------------------------------------------------- utility (sentinel setups) league counts

def util_counts(con, patches, maps_ref, sentinels: list[str]) -> dict:
    """Sentinel setup casts on defense (buy phase or first 15 s, the Utility tab's \"setup\"), by the part of the map
    (nearest callout's region) they were cast from, as ROUND counts:

        rounds  {(map, team, agent): defense rounds this team played the agent (maps with an ability supplement)}
        setup   {(map, team, agent, ability, region): defense rounds with at least one such setup cast there}
    """
    params = {**patch_params(patches), "agents": sentinels}
    setup = {}
    for mk, tid, agent, ability, region, n in con.execute(f"""
            WITH {VG}, {callouts_cte(maps_ref)},
            c AS (SELECT s.cast_id, vg.map, ctx.round_number, ctx.game_id, gp.team_id, gp.agent, s.ability, s.x, s.y
                  FROM ability_casts s JOIN ability_casts ctx ON ctx.cast_id = s.sup_event_id
                  JOIN vg ON vg.game_id = ctx.game_id
                  JOIN rounds r ON r.game_id = ctx.game_id AND r.round_number = ctx.round_number
                  JOIN game_players gp ON gp.game_id = ctx.game_id AND gp.player_id = s.player_id
                  WHERE s.in_supplement AND s.sup_in_grid AND s.x IS NOT NULL AND r.counted
                    AND ctx.side = 'defender' AND (ctx.in_buy_phase OR ctx.secs_after_buy <= 15)
                    AND list_contains($agents, gp.agent)),
            cr AS (SELECT c.cast_id, any_value(c.map) AS map, any_value(c.team_id) AS team_id,
                          any_value(c.agent) AS agent, any_value(c.ability) AS ability, any_value(c.game_id) AS game_id,
                          any_value(c.round_number) AS rn, arg_min(co.region, (co.x - c.x) ^ 2 + (co.y - c.y) ^ 2) AS region
                   FROM c JOIN co ON co.map = c.map GROUP BY c.cast_id)
            SELECT map, team_id, agent, ability, region, count(DISTINCT (game_id, rn)) FROM cr GROUP BY ALL""",
            params).fetchall():
        setup[(mk, tid, agent, ability, region)] = n
    rounds = {}
    for mk, tid, agent, n in con.execute(f"""
            WITH {VG}
            SELECT vg.map, tr.team_id, gp.agent, count(*)
            FROM team_rounds tr JOIN rounds r USING (game_id, round_number) JOIN vg USING (game_id)
            JOIN games g USING (game_id) JOIN series s USING (series_id)
            JOIN game_players gp ON gp.game_id = tr.game_id AND gp.team_id = tr.team_id
            WHERE r.counted AND tr.side = 'defender' AND s.has_supplement AND list_contains($agents, gp.agent)
            GROUP BY ALL""", params).fetchall():
        rounds[(mk, tid, agent)] = n
    return {"setup": setup, "rounds": rounds}


# ---------------------------------------------------------------- the findings

def team_insights(con, tid: str, team_name: str, patches, league: dict, util: dict, refs: tuple[dict, dict],
                  guns: list[str]) -> dict:
    maps_ref_names, agents_ref = refs
    map_name = lambda mk: maps_ref_names.get(mk, {}).get("name", mk.title())  # noqa: E731
    agent_name = lambda a: agents_ref.get(a, {}).get("name", a.title())  # noqa: E731
    def ability_name(a: str, ab: str) -> str:
        name = agents_ref.get(a, {}).get("abilities", {}).get(ab) or ab.replace("-", " ")
        return name.title() if name.isupper() or name.islower() else name     # "ALARMBOT" -> "Alarmbot"
    out: list[dict] = []
    add = lambda f: f and out.append(f)  # noqa: E731
    T = team_name

    sides, fk, gun_rows, spike = league["sides"], league["fk"], league["guns"], league["spike"]
    team_maps = sorted({k[0] for k in sides if k[1] == tid})

    # ---- guns: side split of kills + hold rate per side
    for gun in guns:
        G = gun.title()
        g_short = GUN_WORD.get(gun, G)
        mine = {k: v for k, v in gun_rows.items() if k[0] == gun and k[2] == tid}
        lg = {k: v for k, v in gun_rows.items() if k[0] == gun}
        tk = {s: _sum(mine, lambda k, s=s: k[3] == s) for s in ("attacker", "defender")}
        lk = {s: _sum(lg, lambda k, s=s: k[3] == s) for s in ("attacker", "defender")}
        n_kills = tk["attacker"][0] + tk["defender"][0]
        if n_kills >= MIN_N["gun_side"]:
            c = compare(tk["defender"][0], n_kills, lk["defender"][0], lk["defender"][0] + lk["attacker"][0])
            top = gun_players(con, tid, gun, patches)
            who = (f" {top[0][0]}: {top[0][1]:,} of the {n_kills:,} kills, {top[0][2]:,} first kills." if top else "")
            atk_hold = compare(tk["attacker"][2], tk["attacker"][1], lk["attacker"][2], lk["attacker"][1])
            if c["pct"] >= 97:
                head = f"{T}'s {G} is a defense-only weapon: {c['k']:,} of {c['n']:,} {g_short} kills on defense"
            elif c["diff"] > 0:
                head = f"{T} use the {G} on defense: {c['k']:,} of {c['n']:,} {g_short} kills"
            else:
                head = f"{T} take the {G} on attack more than most: {c['n'] - c['k']:,} of {c['n']:,} {g_short} kills on attack"
            ev = (f"{pct_s(c['pct'])} on defense vs league {pct_s(c['league_pct'])}. {g_short} held in "
                  f"{atk_hold['k']:,} of {atk_hold['n']:,} attack rounds ({pct_s(atk_hold['pct'])}) vs league "
                  f"{pct_s(atk_hold['league_pct'])}.{who}")
            add(finding("gun_side", c, head, ev, {"tab": "weapons", "query": {"gun": gun}}, f"gun_side:{gun}", gun=gun))
        for side in ("defender", "attacker"):
            t = tk[side]
            c = compare(t[2], t[1], lk[side][2], lk[side][1])
            if gun != "operator" and c["diff"] < 0:
                continue                       # "rarely buys an Odin" isn't a habit worth leading with
            more = "more" if c["diff"] > 0 else "less"
            head = f"{T} hold the {G} {more} than most on {SIDE_WORD[side]}: {c['k']:,} of {c['n']:,} rounds"
            ev = f"{pct_s(c['pct'])} of {SIDE_WORD[side]} rounds with an {G} at the end of the buy phase vs league {pct_s(c['league_pct'])}."
            add(finding("gun_hold", c, head, ev, {"tab": "weapons", "query": {"gun": gun, "side": side}},
                        f"gun_hold:{gun}:{side}", gun=gun))

    # ---- sentinel setups (round share) vs every team's same agent on the same map
    who_played = agent_players(con, tid, patches)
    for (mk, team, agent), n in util["rounds"].items():
        if team != tid or n < MIN_N["util_setup"]:
            continue
        lg_rounds = sum(v for (m2, _t, a2), v in util["rounds"].items() if m2 == mk and a2 == agent)
        best = None
        for (m2, t2, a2, ab, region), k in util["setup"].items():
            if (m2, t2, a2) != (mk, tid, agent) or region not in (*SITES, "Mid"):
                continue
            lk = sum(v for (m3, _t, a3, ab3, r3), v in util["setup"].items()
                     if m3 == mk and a3 == agent and ab3 == ab and r3 == region)
            c = compare(k, n, lk, lg_rounds)
            if c["diff"] <= 0:
                continue
            if best is None or strength(c) > strength(best[0]):
                best = (c, ab, region)
        if best:
            c, ab, region = best
            player = who_played.get((mk, agent))
            area = f"{region} site area" if region in SITES else "Mid"
            head = (f"{agent_name(agent)}{f' ({player})' if player else ''} sets up {ability_name(agent, ab)} in the "
                    f"{area} on {map_name(mk)} defense: {c['k']:,} of {c['n']:,} rounds")
            ev = (f"{pct_s(c['pct'])} of their defense rounds on {agent_name(agent)} vs {pct_s(c['league_pct'])} for the "
                  f"average {agent_name(agent)}.")
            add(finding("util_setup", c, head, ev, {"tab": "utility", "query": {"map": mk, "agent": agent}},
                        f"util:{mk}:{agent}:{ab}", map=mk, agent=agent, player=player, ability=ab))

    # ---- spike: plant site, post-plant, retakes (all round types)
    for mk in team_maps:
        def spk(side, team=None):
            tot = {"rounds": 0, "plants": 0, "won_after": 0, "sites": Counter()}
            for (m2, t2, s2, _rt), v in spike.items():
                if m2 == mk and s2 == side and (team is None or t2 == team):
                    tot["rounds"] += v["rounds"]
                    tot["plants"] += v["plants"]
                    tot["won_after"] += v["won_after"]
                    tot["sites"].update(v["sites"])
            return tot
        ta, la = spk("attacker", tid), spk("attacker")
        td, ld = spk("defender", tid), spk("defender")
        M = map_name(mk)
        link = {"tab": "maps", "path": [mk], "query": {"view": "spike"}}
        best = None
        for s in SITES:
            if la["sites"].get(s, 0) == 0:
                continue
            c = compare(ta["sites"].get(s, 0), sum(ta["sites"].values()), la["sites"][s], sum(la["sites"].values()))
            if best is None or strength(c) > strength(best[0]):
                best = (c, s)
        if best:
            c, s = best
            head = (f"{T} favor {s} on {M}: {c['k']:,} of {c['n']:,} plants on {s}" if c["diff"] > 0 else
                    f"{T} rarely hit {s} on {M}: {c['k']:,} of {c['n']:,} plants on {s}")
            ev = f"{pct_s(c['pct'])} of their plants on {s} vs league {pct_s(c['league_pct'])} ({c['league_n']:,} plants on {M})."
            add(finding("plant_site", c, head, ev, link, f"plant:{mk}", map=mk))
        c = compare(ta["won_after"], ta["plants"], la["won_after"], la["plants"])
        head = f"{'Strong' if c['diff'] > 0 else 'Weak'} post-plant on {M}: won {c['k']:,} of {c['n']:,} rounds after planting"
        ev = f"{pct_s(c['pct'])} vs league {pct_s(c['league_pct'])} after a plant on {M}."
        add(finding("post_plant", c, head, ev, link, f"post:{mk}", map=mk))
        c = compare(td["won_after"], td["plants"], ld["won_after"], ld["plants"])
        head = f"{'Strong' if c['diff'] > 0 else 'Weak'} retakes on {M}: won {c['k']:,} of {c['n']:,} rounds after the opponent planted"
        ev = f"{pct_s(c['pct'])} vs league {pct_s(c['league_pct'])} on {M} defense once the spike is down."
        add(finding("retake", c, head, ev, link, f"retake:{mk}", map=mk))

    # ---- pistol rounds per side (all maps)
    for side in ("attacker", "defender"):
        t = _sum(league["pistol"], lambda k, side=side: k[1] == tid and k[2] == side)
        lsum = _sum(league["pistol"], lambda k, side=side: k[2] == side)
        if t[0]:
            c = compare(t[1], t[0], lsum[1], lsum[0])
            head = (f"{'Strong' if c['diff'] > 0 else 'Weak'} {SIDE_WORD[side]} pistols: won {c['k']:,} of {c['n']:,} "
                    f"{SIDE_WORD[side]} pistol rounds")
            ev = f"{pct_s(c['pct'])} vs league {pct_s(c['league_pct'])} for {SIDE_WORD[side]} pistol rounds."
            add(finding("pistol", c, head, ev, {"tab": "matches"}, f"pistol:{side}"))

    # ---- first contact and side win rates per map
    for mk in team_maps:
        M = map_name(mk)
        for side in ("attacker", "defender"):
            t = fk.get((mk, tid, side))
            if t:
                lsum = _sum(fk, lambda k: k[0] == mk and k[2] == side)
                c = compare(t[1], t[0], lsum[1], lsum[0])
                head = (f"{'Win' if c['diff'] > 0 else 'Lose'} the opening duel on {M} {SIDE_WORD[side]}: "
                        f"first kill in {c['k']:,} of {c['n']:,} rounds")
                ev = f"{pct_s(c['pct'])} vs league {pct_s(c['league_pct'])} for {SIDE_WORD[side]} teams on {M}."
                add(finding("first_contact", c, head, ev, {"tab": "maps", "path": [mk], "query": {"side": side}},
                            f"fc:{mk}:{side}", map=mk))
            t = sides.get((mk, tid, side))
            if t:
                lsum = _sum(sides, lambda k: k[0] == mk and k[2] == side)
                c = compare(t[1], t[0], lsum[1], lsum[0])
                head = (f"{'Strong' if c['diff'] > 0 else 'Weak'} {SIDE_WORD[side]} on {M}: won {c['k']:,} of {c['n']:,} "
                        f"{SIDE_WORD[side]} rounds")
                ev = f"{pct_s(c['pct'])} vs league {pct_s(c['league_pct'])} for {SIDE_WORD[side]} on {M}."
                add(finding("map_side", c, head, ev, {"tab": "maps", "path": [mk]}, f"side:{mk}:{side}", map=mk))

    # ---- league-wide reference numbers the Overview / Maps pages show next to the team's own
    base = {"sides": {}, "pistol": {}, "fk": {}, "maps": {}}
    for side in ("attacker", "defender"):
        s = _sum(sides, lambda k, side=side: k[2] == side)
        base["sides"][side] = round(100 * s[1] / s[0], 1) if s[0] else None
        s = _sum(league["pistol"], lambda k, side=side: k[2] == side)
        base["pistol"][side] = round(100 * s[1] / s[0], 1) if s[0] else None
        s = _sum(fk, lambda k, side=side: k[2] == side)
        base["fk"][side] = round(100 * s[1] / s[0], 1) if s[0] else None
    for mk in team_maps:
        e = {}
        for side in ("attacker", "defender"):
            s = _sum(sides, lambda k, side=side: k[0] == mk and k[2] == side)
            f = _sum(fk, lambda k, side=side: k[0] == mk and k[2] == side)
            e[side] = {"win_pct": round(100 * s[1] / s[0], 1) if s[0] else None,
                       "fk_pct": round(100 * f[1] / f[0], 1) if f[0] else None}
        base["maps"][mk] = e

    out.sort(key=lambda f: (CONF_RANK[f["stat"]["conf"]], -f["strength"]))
    # one utility habit per player + ability (the same Trapwire setup on two maps is one habit): keep the best-ranked
    seen: set[tuple] = set()
    kept: list[dict] = []
    for f in out:
        if f["kind"] == "util_setup":
            k = (f.get("player") or f.get("agent"), f.get("agent"), f.get("ability"))
            if k in seen:
                continue
            seen.add(k)
        kept.append(f)
    out = kept
    # Pinned: the Operator side habit ("Op kills only on defense") answers the category brief's own
    # example directly, so a non-low-confidence one always leads the headline.
    pinned = [f for f in out if f["kind"] == "gun_side" and f.get("gun") == "operator" and f["stat"]["conf"] != "low"]
    out = pinned[:1] + [f for f in out if f not in pinned[:1]]
    # the headline: the strongest finding of each kind (3 different kinds, high / medium confidence first)
    hero: list[dict] = []
    for f in out:
        if len(hero) < HERO and f["stat"]["conf"] != "low" and all(h["kind"] != f["kind"] for h in hero):
            hero.append(f)
    for f in out:      # not enough strong kinds: fill with the next best
        if len(hero) < HERO and f not in hero:
            hero.append(f)
    for f in hero:
        f["hero"] = True
    ranked = (hero + [f for f in out if f not in hero])[:TOP]
    return {"team": tid, "patches": patches, "findings": ranked, "candidates": len(out), "baseline": base,
            "maps": league["maps"].get(tid, 0),
            "rules": {"min_diff_pts": MIN_DIFF_PTS, "min_n": MIN_N,
                      "confidence": [{"label": lab, "max_p": p, "min_n": n} for lab, p, n in CONF_RULES]}}
