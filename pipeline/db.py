"""Recon's DuckDB database: the single source of truth the app reads (live, through the local API).

    pipeline/out/recon.duckdb   (git-ignored: it holds per-event data derived from the licensed GRID files)

ingest.py reads every GRID match file ONCE, validates each map and loads everything here (and the app's
"Upload match" button runs the same code for one match); the local API (api.py) and its queries/ only read this
file. The schema below is the whole data model; docs/database.md has the diagram, column notes and example
queries (and how to open the file in DataGrip / PyCharm).

Conventions
    ids          GRID ids as text (series '2972877', game UUID, team '79', player '174466')
    times        TIMESTAMP in UTC; `*_s` columns are seconds (DOUBLE)
    round_time_s seconds since the barriers dropped (end of buy phase; round start if GRID sent no buy-phase
                 end), rounded to 0.1 s, the same clock the website shows. Negative = during the buy phase.
    positions    game units (cm), as GRID / the ability supplement report them; the queries convert them
                 to minimap coordinates (geometry.py)
    validity     games.valid / rounds.counted mark what the analytics use. Skipped maps stay in the database
                 (with their reasons in games.skip_reasons and validation_log) so they can be inspected.
"""
from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path

import duckdb

from common import OUT

# RECON_DB=/path/to/other.duckdb points everything (ingest, API) at another database file, e.g. a test copy
DB_PATH = Path(os.environ.get("RECON_DB") or OUT / "recon.duckdb").expanduser()

# Bump when the tables or the way they are filled change: ingest.py then reloads every series.
SCHEMA_VERSION = 1

# (table, CREATE statement, comment). Order = load order (parents before children).
TABLES: list[tuple[str, str, str]] = [
    ("db_info", """
        key   VARCHAR PRIMARY KEY,
        value VARCHAR
    """, "Key/value facts about this database file (schema version, when it was loaded)."),

    ("series", """
        series_id       VARCHAR PRIMARY KEY,
        tournament      VARCHAR,     -- 'VCT Americas - Stage 1 2025 (Regular Season: Group B)'
        event           VARCHAR,     -- tournament without the stage: 'VCT Americas - Stage 1 2025'
        league          VARCHAR,     -- event without the split: 'VCT Americas'
        region          VARCHAR,     -- Americas / EMEA / Pacific / International / Other (for the team picker)
        format          VARCHAR,     -- GRID series format, e.g. 'best-of-3'
        started_at      TIMESTAMP,
        grid_valid      BOOLEAN,     -- GRID's own 'valid' flag on the series (maps are still checked one by one)
        sessions        INTEGER,     -- feed sessions (a reconnect starts a new one)
        has_supplement  BOOLEAN,     -- an ability supplement file exists (needed for utility positions)
        events_file     VARCHAR,     -- file name under grid-data/val/
        source_mtime    DOUBLE,      -- modification time of the events / supplement files when loaded
        loaded_at       TIMESTAMP
    """, "One GRID series = one match = one events file (+ optional ability supplement)."),

    ("teams", """
        team_id VARCHAR PRIMARY KEY,
        name    VARCHAR              -- name in the team's most recent game
    """, "Every team seen in the feed."),

    ("players", """
        player_id VARCHAR PRIMARY KEY,
        name      VARCHAR            -- name in the player's most recent game
    """, "Every player seen in the feed."),

    ("games", """
        game_id         VARCHAR PRIMARY KEY,
        series_id       VARCHAR,
        game_number     INTEGER,     -- map 1, 2, 3 of the series
        series_order    INTEGER,     -- order of the map in the series (feed session, then game number)
        session         INTEGER,
        map             VARCHAR,     -- lower-case map name: 'haven'
        patch           VARCHAR,     -- game version '12.07' (GRID titleVersion; meta/games.csv as fallback)
        patch_major     INTEGER,     -- 12
        patch_source    VARCHAR,     -- 'feed' | 'games_csv' | NULL (unknown)
        started_at      TIMESTAMP,   -- map start (series start if GRID didn't say)
        winner_team_id  VARCHAR,
        rounds_played   INTEGER,     -- counted rounds (valid maps)
        kill_events     INTEGER,     -- player-killed-player events GRID sent for this map
        rolled_back     BOOLEAN,     -- GRID restarted this map (an abandoned attempt)
        valid           BOOLEAN,     -- passed every validation rule: only valid maps feed the analytics
        skip_reasons    VARCHAR[],   -- why it is not valid (empty when valid)
        warnings        VARCHAR[]    -- non-fatal issues, e.g. an unfinished round that was dropped
    """, "One map played (GRID calls it a game), valid or not."),

    ("game_teams", """
        game_id      VARCHAR,
        team_id      VARCHAR,
        team_no      INTEGER,        -- 1 or 2: the order GRID lists the teams in
        team_name    VARCHAR,        -- name shown in this game (teams get renamed)
        final_score  INTEGER,        -- GRID's final score for the map
        PRIMARY KEY (game_id, team_id)
    """, "The two teams of a map. Rounds won and sides per round are in team_rounds."),

    ("game_players", """
        game_id      VARCHAR,
        player_id    VARCHAR,
        team_id      VARCHAR,
        player_no    INTEGER,        -- order GRID lists the player in within the team
        player_name  VARCHAR,        -- name shown in this game
        agent        VARCHAR,        -- 'cypher'; NULL for a listed bench player who didn't play
        PRIMARY KEY (game_id, player_id)
    """, "Who played which agent in a map."),

    ("rounds", """
        game_id         VARCHAR,
        round_number    INTEGER,
        counted         BOOLEAN,     -- the round counts for the analytics (valid map, finished round)
        started_at      TIMESTAMP,
        buy_ended_at    TIMESTAMP,   -- barriers drop (NULL if GRID didn't send it)
        ended_at        TIMESTAMP,
        won_at          TIMESTAMP,
        winner_team_id  VARCHAR,
        win_type        VARCHAR,     -- GRID winType, e.g. 'opponentEliminated', 'bombExploded'
        buy_phase_s     DOUBLE,      -- length of the buy phase
        length_s        DOUBLE,      -- barriers drop -> round won
        PRIMARY KEY (game_id, round_number)
    """, "Every round GRID started (and didn't take back), for every map."),

    ("team_rounds", """
        game_id         VARCHAR,
        round_number    INTEGER,
        team_id         VARCHAR,
        side_no         INTEGER,     -- order of the team in GRID's round state (NULL: not in it)
        side            VARCHAR,     -- 'attacker' | 'defender'
        won             BOOLEAN,     -- NULL if GRID never reported a winner for the round
        loadout_total   INTEGER,     -- sum of the players' loadout value when the buy phase ended
        money_total     INTEGER,     -- money left in the bank at that moment
        players_counted INTEGER,
        players_priced  INTEGER,     -- players without a loadout value, priced from their inventory
        avg_loadout     INTEGER,     -- loadout_total / players_counted, rounded
        round_type      VARCHAR,     -- 'pistol' | 'eco' | 'force' | 'full' (economy.py); NULL without a snapshot
        bonus           BOOLEAN,     -- round 3 / 15 after winning that half's pistol AND conversion round (2 / 14)
        PRIMARY KEY (game_id, round_number, team_id)
    """, "Each team in each round: side, result and economy (round type)."),

    ("player_rounds", """
        game_id        VARCHAR,
        round_number   INTEGER,
        player_id      VARCHAR,
        team_id        VARCHAR,
        loadout_value  INTEGER,      -- what the player's gear was worth when the buy phase ended
        money          INTEGER,      -- unspent money at that moment
        inventory      VARCHAR[],    -- every item held then (GRID item ids, GRID order)
        guns           VARCHAR[],    -- the guns in it, sorted ('operator', 'vandal'; no shields / knife / spike)
        kills          INTEGER,      -- enemy kills (team kills excluded)
        deaths         INTEGER,      -- deaths to an enemy
        assists        INTEGER,
        damage         INTEGER,      -- damage dealt to enemies
        PRIMARY KEY (game_id, round_number, player_id)
    """, "Each player in each round: end-of-buy loadout + inventory and their box score."),

    ("kills", """
        game_id             VARCHAR,
        round_number        INTEGER,
        kill_no             INTEGER, -- order in the feed within the round (1 = first event)
        occurred_at         TIMESTAMP,
        round_time_s        DOUBLE,
        killer_id           VARCHAR,
        victim_id           VARCHAR,
        killer_team_id      VARCHAR, -- NULL if the player isn't on a roster of this map
        victim_team_id      VARCHAR,
        weapon              VARCHAR, -- GRID weapon id ('operator'); if the kill event has none: the killer's
                                     -- last damage source on the victim
        weapon_from_damage  BOOLEAN, -- weapon came from that damage fallback
        assister_ids        VARCHAR[],
        team_kill           BOOLEAN,
        first_blood         BOOLEAN, -- first kill of the round between enemies, both on the rosters
        killer_x DOUBLE, killer_y DOUBLE, killer_z DOUBLE,
        victim_x DOUBLE, victim_y DOUBLE, victim_z DOUBLE,
        PRIMARY KEY (game_id, round_number, kill_no)
    """, "Every kill (player-killed-player), with both positions."),

    ("damage_events", """
        game_id       VARCHAR,
        round_number  INTEGER,
        damage_no     INTEGER,       -- order in the feed within the round
        occurred_at   TIMESTAMP,
        round_time_s  DOUBLE,
        attacker_id   VARCHAR,
        victim_id     VARCHAR,
        source        VARCHAR,       -- weapon or ability that did the damage
        amount        INTEGER,
        attacker_x DOUBLE, attacker_y DOUBLE, attacker_z DOUBLE,
        victim_x DOUBLE, victim_y DOUBLE, victim_z DOUBLE,
        PRIMARY KEY (game_id, round_number, damage_no)
    """, "Every damage event (player-damaged-player). Kept per event: the Match Viewer needs first damage "
         "and who was involved before a first kill; player_rounds.damage has the per-round totals."),

    ("ability_casts", """
        cast_id          VARCHAR PRIMARY KEY, -- GRID event id; 'sup:{series}:{line}' for a supplement row with no
                                              -- feed event to attach to
        game_id          VARCHAR,
        series_id        VARCHAR,
        round_number     INTEGER,    -- round it was cast in (NULL: supplement-only cast, see in_feed)
        cast_no          INTEGER,    -- order in the main feed within the round
        player_id        VARCHAR,
        team_id          VARCHAR,
        side             VARCHAR,    -- caster's side ('attacker' | 'defender')
        ability          VARCHAR,    -- GRID ability id: 'trapwire', 'cyber-cage' (feed and supplement agree)
        slot             VARCHAR,    -- 'GRENADE', 'ABILITY_1', 'ABILITY_2', 'ULTIMATE' (supplement)
        charges          INTEGER,
        occurred_at      TIMESTAMP,  -- main feed time (supplement time for a cast the feed doesn't have)
        round_time_s     DOUBLE,     -- (feed casts only)
        in_buy_phase     BOOLEAN,    -- cast before the barriers dropped; NULL = no round clock for this cast
        secs_after_buy   DOUBLE,     -- seconds after the barriers dropped (0.1 s); NULL during the buy phase
        in_feed          BOOLEAN,    -- the main GRID feed has this cast (player-used-ability)
        undone           BOOLEAN,    -- GRID took the feed event back (player-!used-ability)
        in_supplement    BOOLEAN,    -- the ability supplement has it (3D position + aim)
        sup_line         INTEGER,    -- line number in the supplement file (its natural order)
        sup_event_id     VARCHAR,    -- supplement's grid_event_id (link to the feed event)
        sup_in_grid      BOOLEAN,    -- supplement's own in_grid flag
        sup_occurred_at  TIMESTAMP,  -- supplement's time for the cast
        quality          VARCHAR,    -- supplement position quality: ok / gap_exceeded / missing_both / ...
        x DOUBLE, y DOUBLE, z DOUBLE,                -- where the caster STOOD (supplement rules, grid_events.standing)
        view_x DOUBLE, view_y DOUBLE, view_z DOUBLE, -- aim direction at that moment
        feed_x DOUBLE, feed_y DOUBLE, feed_z DOUBLE  -- caster position in the main feed event (coarser)
    """, "Every ability cast: main feed + ability supplement, joined on the GRID event id."),

    ("spike_events", """
        game_id       VARCHAR,
        round_number  INTEGER,
        spike_no      INTEGER,
        occurred_at   TIMESTAMP,
        round_time_s  DOUBLE,
        event         VARCHAR,       -- 'plant' | 'defuse' | 'explode'
        player_id     VARCHAR,
        team_id       VARCHAR,
        x DOUBLE, y DOUBLE, z DOUBLE,
        PRIMARY KEY (game_id, round_number, spike_no)
    """, "Spike planted / defused / exploded."),

    ("validation_log", """
        series_id  VARCHAR,
        game_id    VARCHAR,
        map        VARCHAR,
        level      VARCHAR,          -- 'skipped' (map not used) | 'warning' (map used) | 'error' (file unreadable)
        message    VARCHAR
    """, "Why maps were skipped, warnings on kept maps, unreadable files."),

    ("meta_series", """
        series_id        VARCHAR PRIMARY KEY,
        event            VARCHAR,
        stage            VARCHAR,
        scheduled_start  TIMESTAMP,
        teams            VARCHAR
    """, "GRID's schedule (grid-data/val/series.csv)."),

    ("meta_games", """
        game_id         VARCHAR PRIMARY KEY,
        row_no          INTEGER,     -- line in the CSV (keeps GRID's order)
        series_id       VARCHAR,
        game_number     INTEGER,
        map             VARCHAR,
        patch           VARCHAR,
        started_at      TIMESTAMP,
        finished        BOOLEAN,
        winner_team_id  VARCHAR,
        team1_id VARCHAR, team1_name VARCHAR, team1_side VARCHAR, team1_score INTEGER,
        team2_id VARCHAR, team2_name VARCHAR, team2_side VARCHAR, team2_score INTEGER
    """, "GRID's game list for VALORANT (grid-data/meta/games.csv); the Match Viewer covers its finished games."),

    ("meta_rosters", """
        row_no          INTEGER,     -- line in the CSV (keeps GRID's order)
        game_id         VARCHAR,
        team_id         VARCHAR,
        player_id       VARCHAR,
        player_name     VARCHAR,
        agent           VARCHAR,
        participation   VARCHAR
    """, "GRID's rosters for VALORANT (grid-data/meta/rosters.csv)."),
]

SERIES_TABLES = ("validation_log", "spike_events", "ability_casts", "damage_events", "kills", "player_rounds",
                 "team_rounds", "rounds", "game_players", "game_teams", "games")


def connect(read_only: bool = True, path: Path = DB_PATH) -> duckdb.DuckDBPyConnection:
    """Open the database. Readers (the API, DataGrip) open it read-only, so several processes can read at once;
    a writer (ingest, an upload) needs the file to itself."""
    if read_only and not path.exists():
        raise SystemExit(f"{path} is missing: run `make db` (pipeline/ingest.py) first")
    path.parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(path), read_only=read_only)
    con.execute("SET enable_progress_bar = false")
    return con


def create_schema(con: duckdb.DuckDBPyConnection) -> None:
    """Create every table (if missing) with its comment."""
    for name, columns, comment in TABLES:
        con.execute(f"CREATE TABLE IF NOT EXISTS {name} ({columns})")
        con.execute(f"COMMENT ON TABLE {name} IS '{comment.replace(chr(39), chr(39) * 2)}'")


def schema_version(con: duckdb.DuckDBPyConnection) -> int | None:
    try:
        row = con.execute("SELECT value FROM db_info WHERE key = 'schema_version'").fetchone()
    except duckdb.CatalogException:
        return None
    return int(row[0]) if row else None


def drop_all(con: duckdb.DuckDBPyConnection) -> None:
    for name, *_ in reversed(TABLES):
        con.execute(f"DROP TABLE IF EXISTS {name}")


# ---------------------------------------------------------------- helpers for the queries

def iso(ts: datetime | None) -> str | None:
    """TIMESTAMP -> GRID's text form '2025-01-16T22:07:06.650Z' (what the website shows and sorts on)."""
    if ts is None:
        return None
    return ts.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ts.microsecond // 1000:03d}Z"


def epoch(ts: datetime | None) -> float | None:
    """TIMESTAMP (UTC) -> Unix seconds, exactly like common.to_seconds() on the original text."""
    return None if ts is None else ts.replace(tzinfo=timezone.utc).timestamp()


def rows(con: duckdb.DuckDBPyConnection, sql: str, params: list | tuple = ()) -> list[dict]:
    """Run a query and return a list of dicts (column name -> value)."""
    cur = con.execute(sql, params)
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]

# Per team and map: the side / pistol / score counts of its counted rounds (one SQL pass over team_rounds).
TEAM_MAP_SQL = """
    SELECT tr.game_id, tr.team_id,
           count(*) FILTER (WHERE tr.won)                                          AS score,
           arg_min(tr.side, tr.round_number)                                       AS first_side,
           count(*) FILTER (WHERE tr.side = 'attacker')                            AS atk_played,
           count(*) FILTER (WHERE tr.side = 'attacker' AND tr.won)                 AS atk_won,
           count(*) FILTER (WHERE tr.side = 'defender')                            AS def_played,
           count(*) FILTER (WHERE tr.side = 'defender' AND tr.won)                 AS def_won,
           count(*) FILTER (WHERE tr.round_number IN (1, 13))                      AS pis_played,
           count(*) FILTER (WHERE tr.round_number IN (1, 13) AND tr.won)           AS pis_won
    FROM team_rounds tr
    JOIN rounds r USING (game_id, round_number)
    JOIN games g USING (game_id)
    WHERE g.valid AND r.counted
    GROUP BY ALL
"""


def map_summaries(con: duckdb.DuckDBPyConnection) -> list[dict]:
    """Every VALID map as one dict (the shape queries/teams, utility and stats work on), in series
    order. Only counted rounds are in it.

        {series_id, game_id, game_number, map, date, patch, patch_major, tournament, event, league, region,
         series_valid, has_supplement, winner, rounds_played, warnings,
         teams: [{id, name, score, first_side, rounds: {attacker|defender: {played, won}}, pistols: {played, won},
                  players: [{id, name, agent}] (sorted by name)}],
         round_log: [[round, winner team id, {team id: side}], ...]}
    """
    maps = rows(con, """
        SELECT g.series_id, g.game_id, g.game_number, g.map, g.started_at, g.patch, g.patch_major,
               s.tournament, s.event, s.league, s.region, s.grid_valid, s.has_supplement,
               g.winner_team_id, g.rounds_played, g.warnings
        FROM games g JOIN series s USING (series_id)
        WHERE g.valid
        ORDER BY g.series_id, g.series_order""")
    counts = {(r["game_id"], r["team_id"]): r for r in rows(con, TEAM_MAP_SQL)}
    teams: dict[str, list] = {}
    for gid, tid, name in con.execute("""SELECT game_id, team_id, team_name FROM game_teams
                                         WHERE game_id IN (SELECT game_id FROM games WHERE valid)
                                         ORDER BY game_id, team_no""").fetchall():
        teams.setdefault(gid, []).append((tid, name))
    players: dict[tuple, list] = {}
    for gid, tid, pid, name, agent in con.execute("""
            SELECT game_id, team_id, player_id, player_name, agent FROM game_players
            WHERE agent IS NOT NULL AND game_id IN (SELECT game_id FROM games WHERE valid)
            ORDER BY game_id, team_id, player_no""").fetchall():
        players.setdefault((gid, tid), []).append({"id": pid, "name": name, "agent": agent})
    log: dict[str, list] = {}
    for gid, n, winner, team_ids, sides in con.execute("""
            SELECT r.game_id, r.round_number, r.winner_team_id,
                   list(tr.team_id ORDER BY tr.side_no), list(tr.side ORDER BY tr.side_no)
            FROM rounds r JOIN team_rounds tr USING (game_id, round_number)
            WHERE r.counted AND tr.side IS NOT NULL
            GROUP BY ALL ORDER BY r.game_id, r.round_number""").fetchall():
        log.setdefault(gid, []).append([n, winner, dict(zip(team_ids, sides))])

    out = []
    for m in maps:
        gid = m["game_id"]
        team_list = []
        for tid, name in teams[gid]:
            c = counts[(gid, tid)]
            team_list.append({
                "id": tid, "name": name, "score": c["score"], "first_side": c["first_side"],
                "rounds": {"attacker": {"played": c["atk_played"], "won": c["atk_won"]},
                           "defender": {"played": c["def_played"], "won": c["def_won"]}},
                "pistols": {"played": c["pis_played"], "won": c["pis_won"]},
                # sorted like the website lists them (Python sort: same tie order as GRID's roster order)
                "players": sorted(players.get((gid, tid), []), key=lambda p: p["name"].lower()),
            })
        out.append({
            "series_id": m["series_id"], "game_id": gid, "game_number": m["game_number"], "map": m["map"],
            "date": iso(m["started_at"]), "patch": m["patch"],
            "patch_major": None if m["patch_major"] is None else str(m["patch_major"]),
            "tournament": m["tournament"], "event": m["event"], "league": m["league"], "region": m["region"],
            "series_valid": m["grid_valid"], "has_supplement": m["has_supplement"], "winner": m["winner_team_id"],
            "rounds_played": m["rounds_played"], "warnings": list(m["warnings"]),
            "teams": team_list, "round_log": log.get(gid, []),
        })
    return out
