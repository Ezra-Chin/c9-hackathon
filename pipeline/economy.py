"""Recon pipeline: round type (pistol / eco / force / full buy) for each team in each round.

Reusable by any build script: ingest.py stores the raw numbers, everything else calls
`classify_map(map_summary)` (or `classify(...)` directly) to get the label.

WHERE THE NUMBERS COME FROM
    GRID sends a full-state snapshot when the buy phase ends (`round-ended-freezetime`). It holds every
    player's `loadoutValue`: what the gear they are holding is worth (guns + shields + abilities),
    which is "how much the team spent", including guns a teammate dropped for them. If a player has no
    `loadoutValue`, we add it up from their inventory with the price list below (abilities not counted).

HOW A ROUND IS LABELLED (per team, from the AVERAGE loadout per player at the end of the buy phase)
    pistol   rounds 1 and 13 (the first round of each half; overtime rounds are never pistols)
    eco      average loadout <  ECO_MAX       (1,000: pistols / Shorty and maybe light shields)
    force    ECO_MAX <= average < FULL_MIN    (half buy / force buy: SMGs, Sheriffs, Bulldogs, rifles
                                               without shields, a mix of rifles and pistols)
    full     average >= FULL_MIN              (3,900: rifles or Op with heavy shields for most of the team)
    These are the usual stats-site buckets: vlr.gg's team-loadout bands are Eco 0-5k, Semi-eco 5-10k,
    Semi-buy 10-20k, Full buy 20k+ (team totals); we merge semi-eco + semi-buy into "force" and put the
    full-buy line a little under 20k (3,900 a player = 19.5k) so a full rifle buy with one light shield
    still counts as full. The cut-offs sit in the quiet parts of the real distribution
    (see README, "Round types").
    bonus    sub-label (not its own filter): round 2 / 14 after the team WON that half's pistol, when the
             round is eco or force (they kept their cheap pistol-round guns instead of buying rifles).
"""
from __future__ import annotations

PISTOL_ROUNDS = (1, 13)
ECO_MAX = 1000      # average loadout per player below this = eco
FULL_MIN = 3900     # average loadout per player at or above this = full buy

ROUND_TYPES = ("pistol", "eco", "force", "full")
LABELS = {"pistol": "Pistol", "eco": "Eco", "force": "Force", "full": "Full buy"}

# Fallback price list (credits) for a player without `loadoutValue`. GRID inventory item ids.
PRICES = {
    "classic": 0, "shorty": 300, "frenzy": 450, "ghost": 500, "sheriff": 800,
    "stinger": 1100, "spectre": 1600, "bucky": 850, "judge": 1850,
    "bulldog": 2050, "guardian": 2250, "phantom": 2900, "vandal": 2900,
    "marshal": 950, "outlaw": 2400, "operator": 4700, "ares": 1600, "odin": 3200,
    "lightshield": 400, "heavyshield": 1000, "regenshield": 650,
}


def inventory_value(player: dict) -> int:
    items = ((player.get("inventory") or {}).get("items")) or []
    return sum(PRICES.get(i.get("id", ""), 0) * max(1, int(i.get("quantity") or 1)) for i in items)


def team_buys(game_state: dict) -> dict[str, list[int]]:
    """From the full game state at the end of the buy phase: {team id: [loadout sum, money sum,
    players counted, players whose value came from the inventory fallback]}."""
    out: dict[str, list[int]] = {}
    for team in game_state.get("teams") or []:
        tid = team.get("id")
        players = [p for p in team.get("players") or [] if p.get("participationStatus", "active") == "active"]
        if not tid or not players:
            continue
        loadout = money = fallback = 0
        for p in players:
            if isinstance(p.get("loadoutValue"), (int, float)):
                loadout += int(p["loadoutValue"])
            else:
                loadout += inventory_value(p)
                fallback += 1
            money += int(p.get("money") or 0)
        out[tid] = [loadout, money, len(players), fallback]
    return out


def classify(round_no: int, avg_loadout: float | None) -> str | None:
    """Round type for one team: 'pistol' | 'eco' | 'force' | 'full', or None without a snapshot."""
    if round_no in PISTOL_ROUNDS:
        return "pistol"
    if avg_loadout is None:
        return None
    if avg_loadout < ECO_MAX:
        return "eco"
    if avg_loadout < FULL_MIN:
        return "force"
    return "full"


def classify_rounds(buys: dict[int, dict[str, list[int]]], winners: dict[int, str | None]) -> dict[int, dict[str, dict]]:
    """buys = {round: {team: [loadout, money, n, fallback]}}, winners = {round: winning team id}.

    Returns {round: {team: {"type", "avg", "bonus"}}}. Rounds without a buy snapshot get type None
    (except pistols, which are known from the round number alone)."""
    teams = {t for b in buys.values() for t in b} | {w for w in winners.values() if w}
    out: dict[int, dict[str, dict]] = {}
    for n in sorted(set(buys) | set(winners)):
        out[n] = {}
        for tid in teams:
            b = (buys.get(n) or {}).get(tid)
            avg = round(b[0] / b[2]) if b and b[2] else None
            rt = classify(n, avg)
            bonus = (rt in ("eco", "force") and (n - 1) in PISTOL_ROUNDS and winners.get(n - 1) == tid)
            out[n][tid] = {"type": rt, "avg": avg, "bonus": bonus}
    return out


def classify_map(m: dict) -> dict[int, dict[str, dict]]:
    """Round types for an ingested map summary (pipeline/out/maps.json entry, needs its "economy")."""
    buys = {int(n): v for n, v in (m.get("economy") or {}).items()}
    winners = {n: w for n, w, _sides in m.get("round_log") or []}
    return classify_rounds(buys, winners)
