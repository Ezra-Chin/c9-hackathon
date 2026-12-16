"""Map geometry and agent names from the public valorant-api.com reference files in pipeline/ref/.

Game position (cm) -> minimap position (0-1 fractions of the minimap image):
    img_x = game_y * xMultiplier + xScalarToAdd
    img_y = game_x * yMultiplier + yScalarToAdd
valorant-api.com's formula swaps the axes (checked by drawing callouts and casts on the real Haven minimap).
"""
from __future__ import annotations

import json
import math

from common import REF, slug

MAPS_REF = REF / "valorant-api-maps.json"
AGENTS_REF = REF / "valorant-api-agents.json"

# GRID ability ids that don't match a valorant-api.com ability name
EXTRA_ABILITY_NAMES = {
    "hunter's-fury": "Hunter's Fury", "viper's-pit": "Viper's Pit", "nebula-dissipate": "Nebula / Dissipate",
    "stars": "Astral Form (Stars)", "light-speed": "Light Speed", "cascade": "Cascade",
}


class MapInfo:
    """One map: name, minimap image, the coordinate conversion and its callouts (in game units)."""

    def __init__(self, m: dict):
        self.name: str = m["displayName"]
        self.image: str = m["displayIcon"]
        self.x_mult: float = m["xMultiplier"]
        self.y_mult: float = m["yMultiplier"]
        self.x_add: float = m["xScalarToAdd"]
        self.y_add: float = m["yScalarToAdd"]
        self.callouts: list[dict] = [  # {"name", "region", "x", "y"}
            {"name": f'{c["superRegionName"]} {c["regionName"]}', "region": c["superRegionName"],
             "x": c["location"]["x"], "y": c["location"]["y"]}
            for c in (m.get("callouts") or [])
        ]
        self._near: dict[tuple[float, float], tuple[dict, float]] = {}   # memo: the same casts get looked up often

    @property
    def image_url(self) -> str:
        return self.image

    def to_minimap(self, gx: float, gy: float) -> tuple[float, float]:
        """Game position (cm) -> minimap position as 0-1 fractions of the image (axes swapped, see above)."""
        return gy * self.x_mult + self.x_add, gx * self.y_mult + self.y_add

    uv = to_minimap

    def callouts_by_distance(self, gx: float, gy: float) -> list[dict]:
        return sorted(self.callouts, key=lambda c: (c["x"] - gx) ** 2 + (c["y"] - gy) ** 2)

    def nearest_callout(self, gx: float, gy: float) -> tuple[dict, float]:
        """(nearest callout, distance in cm)."""
        hit = self._near.get((gx, gy))
        if hit is None:
            if len(self._near) > 500_000:
                self._near.clear()
            best = self.callouts_by_distance(gx, gy)[0]
            hit = self._near[(gx, gy)] = (best, math.dist((best["x"], best["y"]), (gx, gy)))
        return hit

    def callout(self, gx: float, gy: float) -> str:
        """Name of the nearest callout, or "" if the map has none."""
        if not self.callouts:
            return ""
        return min(self.callouts, key=lambda c: (c["x"] - gx) ** 2 + (c["y"] - gy) ** 2)["name"]


def _maps_ref() -> list[dict]:
    return json.loads(MAPS_REF.read_text())["data"]


def load_maps() -> dict[str, MapInfo]:
    """Every map that has a coordinate conversion, keyed by lower-case name."""
    return {m["displayName"].lower(): MapInfo(m) for m in _maps_ref() if m.get("xMultiplier")}


def load_map(map_name: str) -> MapInfo | None:
    """One map, or None if valorant-api.com has no callouts for it (the utility views need callouts)."""
    m = next((x for x in _maps_ref() if x["displayName"].lower() == map_name.lower() and x.get("callouts")), None)
    return MapInfo(m) if m else None


def load_agent_names() -> tuple[dict[str, str], dict[str, str]]:
    """(agent id -> display name, ability id -> display name) from valorant-api.com."""
    data = json.loads(AGENTS_REF.read_text())["data"]
    agents, abilities = {}, {}
    for a in data:
        if not a.get("isPlayableCharacter"):
            continue
        agents[a["displayName"].lower()] = a["displayName"]
        for ab in a.get("abilities") or []:
            name = ab["displayName"]
            abilities[slug(name)] = name.title() if name.isupper() else name
    abilities.update(EXTRA_ABILITY_NAMES)
    return agents, abilities
