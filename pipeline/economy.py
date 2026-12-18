"""Recon pipeline: round type (pistol / eco / force / full buy) for each team in each round.

ingest.py calls `classify_rounds(...)` for every map and stores the label in the database
(team_rounds.round_type / avg_loadout / bonus); the build scripts read it from there.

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
    bonus    extra flag on top of the type above (a bonus round is still eco / force / full): round 3 / 15 when
             the team WON that half's pistol (1 / 13) AND the conversion round after it (2 / 14).
             Queries work it out from the round winners (BONUS_SQL / is_bonus), so it never depends on how old
             the database is; team_rounds.bonus stores the same flag for new loads.
"""
from __future__ import annotations

PISTOL_ROUNDS = (1, 13)
BONUS_ROUNDS = (3, 15)   # after winning pistol + conversion (rounds 1-2 / 13-14)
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
# Inventory items that are not guns (always there, or armour): left out of player_rounds.guns.
NOT_GUNS = {"melee", "spike", "lightshield", "heavyshield", "regenshield"}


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


def is_bonus(round_no: int, winners: dict[int, str | None], tid: str) -> bool:
    """Bonus round for this team: round 3 / 15 after it won both the pistol and the conversion round."""
    return round_no in BONUS_ROUNDS and winners.get(round_no - 2) == tid and winners.get(round_no - 1) == tid


# The same as a SQL subquery over team_rounds: one row (game_id, round_number, team_id) per bonus round.
BONUS_SQL = """(SELECT b.game_id, b.round_number, b.team_id FROM team_rounds b
    JOIN team_rounds p ON p.game_id = b.game_id AND p.team_id = b.team_id AND p.round_number = b.round_number - 2
    JOIN team_rounds c ON c.game_id = b.game_id AND c.team_id = b.team_id AND c.round_number = b.round_number - 1
    WHERE b.round_number IN (3, 15) AND p.won AND c.won)"""


def classify_rounds(buys: dict[int, dict[str, list[int]]], winners: dict[int, str | None]) -> dict[int, dict[str, dict]]:
    """buys = {round: {team: [loadout, money, n, fallback]}}, winners = {round: winning team id}.

    Returns {round: {team: {"type", "avg", "bonus"}}}. Rounds without a buy snapshot get type None
    (except pistols, which are known from the round number alone)."""
    teams = {t for b in buys.values() for t in b} | {w for w in winners.values() if w}
    out: dict[int, dict[str, dict]] = {}
    for n in sorted(set(buys) | set(winners)):
        out[n] = {}
        for tid in sorted(teams):  # sorted, not set order: keeps the Match Viewer files byte-identical run to run
            b = (buys.get(n) or {}).get(tid)
            avg = round(b[0] / b[2]) if b and b[2] else None
            rt = classify(n, avg)
            bonus = is_bonus(n, winners, tid)
            out[n][tid] = {"type": rt, "avg": avg, "bonus": bonus}
    return out

