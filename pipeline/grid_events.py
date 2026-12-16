"""Small readers for fields inside GRID events and ability-supplement rows (shared by build_match / build_stats)."""
from __future__ import annotations


def standing(cast: dict) -> tuple[dict | None, dict | None]:
    """(position, view) of the caster, following the supplement README's quality rules."""
    q = cast.get("quality")
    if q == "missing_both":
        return None, None
    if q == "gap_exceeded":  # one frame is far away (player probably died): use the closer frame
        frames = [f for f in (cast.get("frame_before"), cast.get("frame_after")) if f]
        f = min(frames, key=lambda f: abs(f["offset_ms"]))
        return f.get("position"), f.get("view")
    ip = cast.get("interpolated") or {}
    return ip.get("position"), ip.get("view")


def pos_of(side: dict | None) -> dict | None:
    """Position of an event's actor / target, if GRID sent one."""
    return (((side or {}).get("state") or {}).get("game") or {}).get("position")


def kill_weapon(ev: dict) -> str | None:
    wk = (((ev["actor"].get("stateDelta") or {}).get("game") or {}).get("weaponKills")) or {}
    return next(iter(wk), None) if isinstance(wk, dict) else None


def damage_source(ev: dict) -> tuple[str | None, int]:
    """(weapon / ability name, damage) of a player-damaged-player event."""
    g = ((ev["actor"].get("stateDelta") or {}).get("game") or {})
    srcs = g.get("damageDealtSources") or []
    name = srcs[0]["source"]["name"] if srcs else None
    return name, int(g.get("damageDealt") or 0)
