"""Round-by-round reader for one GRID events feed: every round's timeline and events, with GRID's undos applied.

GRID's feed is a stream of envelopes, each holding events (`player-killed-player`, `team-won-round`, ...).
When GRID corrects itself it sends the same event type with a '!' (`player-!killed-player`): "forget the
last one of these". `RoundScanner` replays the feed and keeps, per game (map) and round:

    start / buy_end / end / won_at   envelope times (Unix seconds) of round start, end of buy phase, round end, win
    sides, winner, win_type          as GRID's round events report them
    buys                             economy.team_buys() of the full state sent when the buy phase ended
    snapshot                         every player's loadout value, money and inventory at that moment
    casts, damage, kills, spike      the events themselves (position = where GRID says the actor / target stood)

ingest.py feeds it every event of a series (in the same pass as the validation reader) and stores the result
in the DuckDB database; nothing downstream reads the feed again.
"""
from __future__ import annotations

from collections import Counter, defaultdict

from economy import team_buys
from grid_events import damage_source, kill_weapon, pos_of

# undo event -> the per-round list it removes an entry from (the latest entry by the same actor)
UNDO_LISTS = {"player-!used-ability": "casts", "player-!damaged-player": "damage",
              "player-!killed-player": "kills", "player-!completed-plantBomb": "spike",
              "player-!completed-defuseBomb": "spike", "player-!completed-explodeBomb": "spike"}
SPIKE_EVENTS = {"player-completed-plantBomb": "plant", "player-completed-defuseBomb": "defuse",
                "player-completed-explodeBomb": "explode"}
# event types this reader looks at (ingest.py uses it to skip parsing every other envelope)
WANTED = ("series-!started-game", "game-started-round", "round-ended-freezetime", "team-won-round",
          "game-ended-round", "player-used-ability", "player-damaged-player", "player-killed-player",
          *SPIKE_EVENTS)


class RoundScanner:
    """Replays one series feed; call `on_event(ev, t)` for every event in order (t = envelope time)."""

    def __init__(self):
        self.rounds: dict[str, dict[int, dict]] = defaultdict(dict)   # game id -> round number -> round
        self.current: dict[str, int] = {}                               # game id -> round being played
        self.rolled_back: set[str] = set()                              # games GRID restarted
        self.undone: Counter = Counter()                                # undo events applied, by type

    def on_event(self, ev: dict, t: float) -> None:
        kind = ev["type"]
        if kind == "series-!started-game":
            self.rolled_back.add(ev["target"]["id"])
            return
        games = (ev.get("seriesState") or {}).get("games") or []
        if not games:
            return
        gid = games[-1]["id"]          # events always talk about the latest game in the series state
        if "-!" in kind:                # GRID reversed an earlier event: undo it
            self.undone[kind] += 1
            self._undo(gid, kind, ev)
            return

        if kind == "game-started-round":
            st = ev["target"]["state"]
            n = st["sequenceNumber"]
            self.current[gid] = n
            self.rounds[gid][n] = {"n": n, "start": t, "buy_end": None, "end": None, "won_at": None,
                                   "sides": {tm["id"]: tm.get("side") for tm in st.get("teams", [])},
                                   "winner": None, "win_type": None, "buys": None, "snapshot": None,
                                   "casts": [], "damage": [], "kills": [], "spike": []}
            return
        if gid not in self.current:
            return
        rnd = self.rounds[gid][self.current[gid]]
        a = ev.get("actor") or {}

        if kind == "round-ended-freezetime":
            rnd["buy_end"] = t
            if ev.get("includesFullState"):
                rnd["buys"] = team_buys(games[-1]) or None
                rnd["snapshot"] = buy_snapshot(games[-1])
        elif kind == "team-won-round":
            rnd["winner"] = a["id"]
            rnd["won_at"] = t
            rnd["win_type"] = ((a.get("stateDelta") or {}).get("round") or {}).get("winType")
        elif kind == "game-ended-round":
            rnd["end"] = t
        elif kind == "player-used-ability":
            rnd["casts"].append({"eid": ev["id"], "t": t, "p": a["id"], "ab": ev["target"]["id"], "pos": pos_of(a)})
        elif kind == "player-damaged-player":
            src, amt = damage_source(ev)
            rnd["damage"].append({"t": t, "a": a["id"], "v": ev["target"]["id"], "src": src, "amt": amt,
                                  "apos": pos_of(a), "vpos": pos_of(ev["target"])})
        elif kind == "player-killed-player":
            d = (a.get("stateDelta") or {}).get("round") or {}
            rnd["kills"].append({"t": t, "k": a["id"], "v": ev["target"]["id"], "w": kill_weapon(ev),
                                 "kpos": pos_of(a), "vpos": pos_of(ev["target"]),
                                 "as": [x.get("playerId") for x in d.get("killAssistsReceivedFromPlayer") or []
                                        if x.get("playerId")]})
        elif kind in SPIKE_EVENTS:
            rnd["spike"].append({"t": t, "type": SPIKE_EVENTS[kind], "p": a["id"], "pos": pos_of(a),
                                 "team": (a.get("state") or {}).get("teamId")})

    def _undo(self, gid: str, kind: str, ev: dict) -> None:
        """Reverse an earlier event: drop the round, reset a time, or drop the latest matching record."""
        game_rounds = self.rounds[gid]
        if kind == "game-!started-round":
            n = ((ev.get("target") or {}).get("state") or {}).get("sequenceNumber") or self.current.get(gid)
            game_rounds.pop(n, None)
            if game_rounds:
                self.current[gid] = max(game_rounds)
            else:
                self.current.pop(gid, None)
            return
        if gid not in self.current or self.current[gid] not in game_rounds:
            return
        rnd = game_rounds[self.current[gid]]
        if kind == "team-!won-round":
            rnd["winner"] = rnd["won_at"] = rnd["win_type"] = None
        elif kind == "round-!ended-freezetime":
            rnd["buy_end"] = None
        elif kind == "game-!ended-round":
            rnd["end"] = None
        elif kind in UNDO_LISTS:
            items = rnd[UNDO_LISTS[kind]]
            actor = (ev.get("actor") or {}).get("id")
            for i in range(len(items) - 1, -1, -1):
                if items[i]["p" if "p" in items[i] else ("a" if "a" in items[i] else "k")] == actor:
                    del items[i]
                    break


def buy_snapshot(game: dict) -> dict[str, dict]:
    """Every listed player at the end of the buy phase: {player id: {team, loadout, money, items}}."""
    out = {}
    for tm in game.get("teams") or []:
        for p in tm.get("players") or []:
            if not p.get("id"):
                continue
            lv = p.get("loadoutValue")
            out[p["id"]] = {
                "team": tm.get("id"),
                "loadout": int(lv) if isinstance(lv, (int, float)) else None,
                "money": p.get("money"),
                "items": [i.get("id") for i in ((p.get("inventory") or {}).get("items") or []) if i.get("id")],
            }
    return out
