"""The Insights endpoints of the local API (registered by api.py), kept in their own file:

    GET /api/insights/{team}?patches=12.07,12.08          key findings vs the league baseline (queries/insights.py)
    GET /api/spike/{team}?patches=...&rt=pistol|eco|force|full|bonus   plants, post-plant, retakes per map (queries/spike.py)

League counts are worked out once per (data version, patch selection) and shared by every team; the weapon
aggression profile (queries/aggression.py) once per data version (the Weapons tab's stats need it).
"""
from __future__ import annotations

import json

from fastapi import FastAPI

from queries import aggression as q_aggr
from queries import baseline as q_base
from queries import insights as q_ins
from queries import names as q_names
from queries import spike as q_spike
from queries import stats as q_stats


# api.NotFound (a 404), set by register() so this file doesn't import api.py
NOT_FOUND: list[type[Exception]] = [LookupError]


def dumps(obj) -> bytes:
    return json.dumps(obj, separators=(",", ":")).encode()


def parse_patches(raw: str | None) -> tuple[str, ...] | None:
    """'12.07,12.08' -> ('12.07', '12.08'); empty / missing = every patch (None); 'none' = nothing."""
    if raw is None or raw == "":
        return None
    if raw == "none":
        return ()
    return tuple(sorted({p for p in raw.split(",") if p}))


def sentinels(store) -> list[str]:
    return sorted(a for a, ref in store.refs[1].items() if ref.get("role") == "Sentinel")


def league(store, patches) -> dict:
    def compute():
        with store.cursor() as con:
            counts = q_base.league_counts(con, list(patches) if patches is not None else None, store.maps_ref,
                                          q_stats.WEAPONS)
            util = q_ins.util_counts(con, list(patches) if patches is not None else None, store.maps_ref,
                                     sentinels(store))
        return {"counts": counts, "util": util}
    return store.cached(("league", patches), compute)


def weapon_profile(store) -> dict:
    """League median 'forward' position + timing per (gun, map, side), all patches (aggression.py)."""
    def compute():
        with store.cursor() as con:
            return q_aggr.league_weapon_profile(con, store.maps_ref, q_stats.WEAPONS, q_stats.OP_TIMING)
    return store.cached(("weapon_profile",), compute)


def name_extra(store) -> dict[str, str]:
    """Team id -> disambiguation suffix for display names (names.py)."""
    def compute():
        with store.cursor() as con:
            return q_names.disambiguation(con)
    return store.cached(("name_extra",), compute)


def team_name(store, tid: str) -> str:
    return next((t["name"] for t in store.base()["index"] if t["id"] == tid), tid)


def insights(store, tid: str, patches) -> bytes:
    if tid not in store.base()["by_team"]:
        raise NOT_FOUND[0](f"team {tid}")

    def compute():
        lg = league(store, patches)
        with store.cursor() as con:
            data = q_ins.team_insights(con, tid, team_name(store, tid), list(patches) if patches is not None else None,
                                       lg["counts"], lg["util"], store.refs, q_stats.WEAPONS)
        return dumps(data)
    return store.cached(("insights", tid, patches), compute)


def spike(store, tid: str, patches, rt: str | None) -> bytes:
    if tid not in store.base()["by_team"]:
        raise NOT_FOUND[0](f"team {tid}")
    rt = rt if rt in q_spike.FILTERS else None

    def compute():
        lg = league(store, patches)
        with store.cursor() as con:
            data = q_spike.team_spike(con, tid, list(patches) if patches is not None else None, rt,
                                      lg["counts"]["spike"], store.maps_ref, lg["counts"]["spike_bonus"])
        return dumps(data)
    return store.cached(("spike", tid, patches, rt), compute)


def register(app: FastAPI, get_store, respond, not_found: type[Exception]) -> None:
    NOT_FOUND[0] = not_found

    @app.get("/api/insights/{tid}")
    def insights_route(tid: str, patches: str | None = None):
        return respond(lambda: insights(get_store(), tid, parse_patches(patches)))

    @app.get("/api/spike/{tid}")
    def spike_route(tid: str, patches: str | None = None, rt: str | None = None):
        return respond(lambda: spike(get_store(), tid, parse_patches(patches), rt))
