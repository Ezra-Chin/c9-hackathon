"""Clean team names for display.

GRID tells teams with the same name apart with a numbered suffix: "MIBR (1)" (VCT Americas) and "MIBR (2)"
(Game Changers BR). Recon shows the plain name ("MIBR") and only adds something when two DIFFERENT teams (ids)
would otherwise look the same: " GC" for the Game Changers team, else the region ("Evil Geniuses · EMEA").
The database keeps GRID's names untouched; this is applied when the API builds its answers.
"""
from __future__ import annotations

import re
from collections import defaultdict

SUFFIX = re.compile(r"\s*\(\d+\)\s*$")


def clean(name: str | None) -> str:
    return SUFFIX.sub("", name or "").strip() or (name or "")


def disambiguation(con) -> dict[str, str]:
    """{team id: text to add after the clean name} for teams whose clean name is shared with another team id."""
    ids_by_name: dict[str, set] = defaultdict(set)
    league: dict[str, str] = {}
    region: dict[str, str] = {}
    for tid, name, lg, rg in con.execute("""
            SELECT gt.team_id, gt.team_name, s.league, s.region
            FROM game_teams gt JOIN games g USING (game_id) JOIN series s USING (series_id)
            ORDER BY g.started_at NULLS FIRST""").fetchall():
        ids_by_name[clean(name).lower()].add(tid)
        if lg:
            league[tid] = lg            # the latest league wins
        if rg and rg != "International":
            region[tid] = rg
    out: dict[str, str] = {}
    for ids in ids_by_name.values():
        if len(ids) < 2:
            continue
        gc = {t for t in ids if (league.get(t) or "").startswith("Game Changers")}
        for t in ids:
            if t in gc and len(gc) < len(ids):
                out[t] = " GC"
            elif region.get(t) and len({region.get(x) for x in ids}) == len(ids):
                out[t] = f" · {region[t]}"
    return out


def display(name: str | None, tid: str, extra: dict[str, str]) -> str:
    base = clean(name)
    suffix = extra.get(tid, "")
    return base if not suffix or base.endswith(suffix.strip()) else base + suffix


def apply_to_maps(maps: list[dict], extra: dict[str, str]) -> list[dict]:
    """db.map_summaries() entries, with display names (in place)."""
    for m in maps:
        for t in m["teams"]:
            t["name"] = display(t["name"], t["id"], extra)
    return maps


def apply_to_match_ctx(ctx: dict, extra: dict[str, str]) -> dict:
    """queries.match.load_ctx() result, with display names (in place)."""
    for g in ctx["games"]:
        for i in (1, 2):
            if g.get(f"team{i}_name"):
                g[f"team{i}_name"] = display(g[f"team{i}_name"], g.get(f"team{i}_id", ""), extra)
    return ctx
