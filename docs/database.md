# The Recon database (DuckDB)

All of Recon's data lives in one [DuckDB](https://duckdb.org) file: **`pipeline/out/recon.duckdb`**.
`pipeline/ingest.py` reads every GRID match file once, validates every map and loads everything into it (the app's
**⬆ Upload match** runs the same code for one match); the local API (`pipeline/api.py` + `pipeline/queries/`) only
reads it and works out every page live.
DuckDB is an embedded analytics database (like SQLite, but column-based and fast at aggregations): no server,
just a file, a Python package (`duckdb`) and a JDBC driver for the JetBrains IDEs.

The file is **git-ignored** (`pipeline/out/`, `*.duckdb`): it holds per-event data derived from the licensed
GRID files and must never be committed or shared. Rebuild it any time with `make db` (stop Recon first).

```
GRID files (../grid-data)  --make db / ingest.py-->  recon.duckdb  <--read-only--  local API (api.py)  -->  browser
coach's upload (in the app) --ingest.load_one()-->   recon.duckdb  <--read-only--  DataGrip / PyCharm
```

## Loading

```bash
.venv/bin/python pipeline/ingest.py                    # new / changed matches only (seconds when nothing changed)
.venv/bin/python pipeline/ingest.py --force            # re-read every match (~6 min on 14 cores)
.venv/bin/python pipeline/ingest.py --series 2972877   # one match (add --force to re-read it)
.venv/bin/python pipeline/ingest.py --file events_2972877_grid.jsonl.zst --supplement 2972877.jsonl.zst
                                                       # one match file from anywhere, exactly like an upload
```

- **Uploads:** the app's **⬆ Upload match** saves the files in `pipeline/out/uploads/{series id}/` (git-ignored) and
  calls `ingest.load_one()`: the same reader and validation, one transaction, the series replaced if it was already
  there (the app asks first). `make db` also re-reads that folder, so a rebuilt database keeps the uploads.

- **Incremental:** a series is skipped if it is already in the database and its files haven't changed
  (`series.source_mtime`). Changing the schema (`db.SCHEMA_VERSION`) rebuilds everything.
- **Atomic per series:** a re-read series is deleted and re-inserted in one transaction.
- **How:** worker processes read the files in parallel (one pass over each feed), write their rows as JSON
  lines into `pipeline/out/staging/`, and DuckDB bulk-loads them (`read_json`), ~15 s for all tables.
- **Validation:** the rules are in [methodology.md](methodology.md) and `ingest.py`. Skipped maps stay in the
  database (`games.valid = false`, `games.skip_reasons`, `validation_log`) so you can look at them, but every
  analytics query filters on `games.valid AND rounds.counted`. `pipeline/out/validation_report.md` is written
  from the database after each load.

## Diagram

```mermaid
erDiagram
  series ||--o{ games : "has maps"
  games ||--|{ game_teams : "2 teams"
  games ||--|{ game_players : "10 players"
  teams ||--o{ game_teams : ""
  players ||--o{ game_players : ""
  games ||--|{ rounds : ""
  rounds ||--|{ team_rounds : "per team"
  rounds ||--|{ player_rounds : "per player"
  rounds ||--o{ kills : ""
  rounds ||--o{ damage_events : ""
  rounds ||--o{ ability_casts : ""
  rounds ||--o{ spike_events : ""
  games ||--o{ validation_log : "skip reasons / warnings"
  meta_games |o--o| games : "same game_id"
  meta_games ||--o{ meta_rosters : ""
  meta_series ||--o{ meta_games : ""

  series {
    varchar series_id PK
    varchar tournament
    varchar event
    varchar region
    boolean has_supplement
  }
  games {
    varchar game_id PK
    varchar series_id FK
    varchar map
    varchar patch
    timestamp started_at
    varchar winner_team_id
    boolean valid
    varchar_list skip_reasons
  }
  teams {
    varchar team_id PK
    varchar name
  }
  players {
    varchar player_id PK
    varchar name
  }
  game_teams {
    varchar game_id PK
    varchar team_id PK
    int team_no
    varchar team_name
    int final_score
  }
  game_players {
    varchar game_id PK
    varchar player_id PK
    varchar team_id
    varchar agent
  }
  rounds {
    varchar game_id PK
    int round_number PK
    boolean counted
    varchar winner_team_id
    varchar win_type
    double buy_phase_s
    double length_s
  }
  team_rounds {
    varchar game_id PK
    int round_number PK
    varchar team_id PK
    varchar side
    boolean won
    int avg_loadout
    varchar round_type
    boolean bonus
  }
  player_rounds {
    varchar game_id PK
    int round_number PK
    varchar player_id PK
    int loadout_value
    varchar_list guns
    int kills
    int deaths
    int damage
  }
  kills {
    varchar game_id PK
    int round_number PK
    int kill_no PK
    double round_time_s
    varchar killer_id
    varchar victim_id
    varchar weapon
    boolean first_blood
    double killer_x
    double victim_x
  }
  damage_events {
    varchar game_id PK
    int round_number PK
    int damage_no PK
    varchar attacker_id
    varchar victim_id
    varchar source
    int amount
  }
  ability_casts {
    varchar cast_id PK
    varchar game_id
    int round_number
    varchar player_id
    varchar ability
    boolean in_buy_phase
    double x
    double y
    double view_x
  }
  spike_events {
    varchar game_id PK
    int round_number PK
    int spike_no PK
    varchar event
    varchar player_id
    double x
  }
  validation_log {
    varchar series_id
    varchar game_id
    varchar level
    varchar message
  }
  meta_series {
    varchar series_id PK
    varchar event
    varchar stage
  }
  meta_games {
    varchar game_id PK
    int row_no
    boolean finished
    varchar team1_id
    varchar team2_id
  }
  meta_rosters {
    int row_no
    varchar game_id
    varchar player_id
    varchar agent
  }
```

Keys are documented (and unique: primary keys are enforced), but foreign keys are not declared: DuckDB can't
cascade deletes, and every series is replaced as a whole on reload. Join on the columns shown in the diagram.

## Tables

Row counts are for the full hackathon data set (857 series, 2,046 valid maps). The file is ~430 MB.

| Table | Rows | One row per | Notes |
|---|---:|---|---|
| `series` | 857 | GRID series (match) = one events file | tournament / event / league / region, GRID's own valid flag, whether an ability supplement exists |
| `games` | 2,168 | map (GRID "game"), valid or not | map, patch (`patch_source`: feed or meta/games.csv), start, winner, `valid`, `skip_reasons`, `warnings`, `rolled_back` |
| `teams`, `players` | 160 / 820 | team / player | latest name |
| `game_teams` | 4,336 | team in a map | `team_no` (GRID order), name in that game, GRID's final score |
| `game_players` | 21,750 | player in a map | agent (NULL = listed bench player), name in that game |
| `rounds` | 42,589 (41,869 counted) | round GRID started and didn't take back | `counted` = used by the analytics; times; winner; `win_type`; buy-phase and round length |
| `team_rounds` | 85,178 | team in a round | side, won, end-of-buy economy (`loadout_total`, `money_total`, `avg_loadout`), `round_type` (pistol / eco / force / full), `bonus` |
| `player_rounds` | 427,126 | player in a round | end-of-buy `loadout_value`, `money`, `inventory`, `guns`; enemy `kills` / `deaths` / `assists` / `damage` |
| `kills` | 297,521 | kill | time (`round_time_s`), killer / victim + teams, `weapon` (feed, else last damage source), `assister_ids`, `team_kill`, `first_blood`, both 3D positions |
| `damage_events` | 1,140,980 | damage event | attacker / victim, source, amount, both positions. Kept per event (not aggregated): the Match Viewer needs the first damage of a round and who was fighting before the first kill; per-round totals are in `player_rounds.damage` |
| `ability_casts` | 1,523,421 | ability cast | main feed event joined with the ability supplement by GRID event id: round, caster, team, side, ability, slot, `in_buy_phase` / `secs_after_buy`, standing position `x/y/z` + aim `view_x/y/z` (supplement), `feed_x/y/z` (main feed) |
| `spike_events` | 41,183 | plant / defuse / explode | who, when, where |
| `validation_log` | 153 | skip reason / warning / read error | the validation report as a table |
| `meta_series`, `meta_games`, `meta_rosters` | 857 / 2,081 / 20,878 | GRID's CSVs (`val/series.csv`, `meta/games.csv`, `meta/rosters.csv`), VALORANT rows | the Match Viewer's game list and headers |

Every table and column has a comment in the database itself (DataGrip shows them as tooltips and in the
*Quick Documentation* popup, `Ctrl+Q`). The authoritative definition is `TABLES` in
[`pipeline/db.py`](../pipeline/db.py).

### Conventions
- **Ids** are GRID's ids as text: series `'2972877'`, game UUID, team `'79'` (Cloud9), `'3429'` (Cloud9 GC), player `'174466'`.
- **Times** are `TIMESTAMP` in UTC. `round_time_s` = seconds since the barriers dropped (end of the buy phase), to
  0.1 s: the clock the Match Viewer shows. Negative = during the buy phase.
- **Positions** are game units (cm), as GRID reports them. `geometry.py` turns them into minimap coordinates
  (note the swapped axes) and nearest callouts.
- **Valid data only:** `games.valid AND rounds.counted` is what every number on the website uses.
  `rounds.counted = false` covers every round of a skipped map, plus the one unfinished round a few valid maps had
  dropped (13 maps).
- **Agents and abilities** use GRID's ids: `'cypher'`, `'trapwire'`, `'cyber-cage'`. Weapons: `'operator'`, `'vandal'`.
- **Round types** (`team_rounds.round_type`): pistol (rounds 1 and 13), eco (average loadout < 1,000), force
  (< 3,900), full (3,900+); see `economy.py`.

### Ability casts: feed vs. supplement
The main feed has a `player-used-ability` event per cast (round, side, coarse position); the ability supplement has
the precise 3D standing position and aim, linked by `grid_event_id`. `ability_casts` holds both, one row per cast:
- `in_feed` + `in_supplement`: the normal case (joined row).
- `in_supplement` only, `sup_in_grid = false`: casts the main feed doesn't have (mostly buy phase). The Match Viewer
  places them into a round by time.
- `undone = true`: GRID took the feed event back (`player-!used-ability`); kept because the Utility tab has always
  counted these casts when the supplement has them (473 in valid maps, 386 of them with a position; see "Caveats").
- `in_buy_phase` / `secs_after_buy` come from the validator's round clock; NULL means the cast has no round context
  (the Utility tab skips those as `no_round_context`).

## Example queries
More (with comments) in [`docs/queries/examples.sql`](queries/examples.sql): open that file in DataGrip / PyCharm,
attach the Recon data source and run any statement with `Ctrl+Enter`.

**Cypher trapwires on Haven for Cloud9 GC, by side and round type**
```sql
SELECT c.side, tr.round_type, count(*) AS trapwires,
       count(DISTINCT (c.game_id, c.round_number)) AS rounds_with_a_trapwire
FROM ability_casts c
JOIN games g         ON g.game_id = c.game_id
JOIN rounds r        ON r.game_id = c.game_id AND r.round_number = c.round_number
JOIN game_players gp ON gp.game_id = c.game_id AND gp.player_id = c.player_id
JOIN team_rounds tr  ON tr.game_id = c.game_id AND tr.round_number = c.round_number AND tr.team_id = c.team_id
WHERE g.valid AND r.counted
  AND g.map = 'haven' AND c.team_id = '3429' AND gp.agent = 'cypher' AND c.ability = 'trapwire'
GROUP BY ALL ORDER BY ALL;
```

**Operator kills by player and patch**
```sql
SELECT p.name AS player, g.patch, count(*) AS op_kills, count(*) FILTER (WHERE k.first_blood) AS first_bloods
FROM kills k
JOIN games g   ON g.game_id = k.game_id
JOIN rounds r  ON r.game_id = k.game_id AND r.round_number = k.round_number
JOIN players p ON p.player_id = k.killer_id
WHERE g.valid AND r.counted AND k.weapon = 'operator' AND NOT k.team_kill
GROUP BY ALL ORDER BY op_kills DESC LIMIT 25;
```

**A team's side win rates per map** (the same numbers as the Overview's map pool)
```sql
SELECT g.map, tr.side, count(*) AS rounds, round(100 * avg(tr.won::INT), 1) AS win_pct
FROM team_rounds tr
JOIN rounds r USING (game_id, round_number)
JOIN games g  USING (game_id)
WHERE g.valid AND r.counted AND tr.team_id = '79'
GROUP BY ALL ORDER BY g.map, tr.side;
```

From Python: `import duckdb; con = duckdb.connect("pipeline/out/recon.duckdb", read_only=True)`, then
`con.sql("...").show()`. Inside the pipeline use `db.connect()` (read-only by default).

## Open it in DataGrip
1. **File > New > Data Source > DuckDB** (or the `+` in the *Database Explorer*). If DataGrip offers to
   *Download missing driver files*, click it.
2. **File:** pick `pipeline/out/recon.duckdb` in your checkout (absolute path, e.g.
   `~/c9-hackathon/recon/pipeline/out/recon.duckdb`).
3. **Open it read-only** (important): on the **Options** tab tick **Read-only**, and on the **Advanced** tab set
   `duckdb.read_only` to `true`. See [DataGrip and the running app](#datagrip-and-the-running-app) below.
4. **Test Connection**, then **OK**. Expand `recon > main > tables`: every table and column shows its comment.
5. Open a query console (`Ctrl+Shift+Q` / *New > Query Console*), or open `docs/queries/examples.sql` and pick the
   Recon data source in the editor toolbar. Run a statement with `Ctrl+Enter`; results open in the grid, where
   you can sort, filter, export (CSV / JSON / Markdown) or chart them.

## Open it in PyCharm
PyCharm Professional has the same database tools as DataGrip (the project is already open in PyCharm):
1. **View > Tool Windows > Database**, then `+` > **Data Source > DuckDB** (download the driver if asked).
2. Same settings as above: file `pipeline/out/recon.duckdb`, read-only, *Test Connection*, *OK*.
3. Open `docs/queries/examples.sql`, choose the data source in the editor toolbar and run statements with
   `Ctrl+Enter`. SQL in the pipeline's Python strings gets completion too once the data source is attached
   (*Settings > Languages & Frameworks > SQL Dialects*: DuckDB; *SQL Resolution Scopes*: the Recon data source).
4. The run configuration **Pipeline > 1. Ingest: load GRID matches into DuckDB** (re)loads the database; stop Recon
   and disconnect the data source first (see below).

## DataGrip and the running app
DuckDB lets any number of programs **read** the file at once, but a **writer** needs it to itself. Recon is built
around that:

| What | Opens the file | Works while DataGrip is connected read-only? |
|---|---|---|
| Recon running (`make dev`): every page | read-only, the whole time | **yes**: browse the app and query in DataGrip side by side |
| ⬆ Upload match | read-write for the few seconds of the load, then read-only again | **no**: the app says "The database is open in another program (DataGrip...). Disconnect it there, then upload again. Nothing was changed." Click **Disconnect** in the Database Explorer, upload, reconnect. |
| `make db` (ingest) | read-write | **no**, and not while Recon runs either: stop Recon (Ctrl+C) and disconnect DataGrip first |

A DataGrip connection that is *not* read-only takes the write lock itself, so Recon then can't even start
(`Could not set lock on file`): always tick **Read-only**. Tip: *Options > Auto-disconnect after* a few seconds
makes DataGrip let go of the file on its own between queries, so uploads just work.

## The Playbook file (playbook.duckdb)
The coach's own boards (Playbook tab) are kept in a **second** DuckDB file, **`pipeline/out/playbook.duckdb`**
(`RECON_PLAYBOOK_DB=/path` points it elsewhere; the tests use a temporary file). Why not tables in `recon.duckdb`:
- `recon.duckdb` is rebuilt by `make db` at any time; boards are the coach's work and must survive that. `make db`
  never opens `playbook.duckdb`.
- `recon.duckdb` is open read-only the whole time Recon runs; boards are saved all the time (autosave). Two files =
  two locks: a save never waits for the match database, and an upload never blocks a save.
- Boards hold no GRID data: drawings, notes, and links (routes) back into Recon's views with the stat text as shown.
  The file is still git-ignored (`pipeline/out/`, `*.duckdb`) because it is the staff's private game plan.

The API (`pipeline/playbook_api.py`, routes under `/api/playbook/`) opens the file per request, works in one
transaction and closes it: reads read-only, saves read-write. So DataGrip can be connected **read-only** next to
the running app; a save while DataGrip holds it gets HTTP 423 ("disconnect DataGrip"), the board stays in the
browser and is retried. Schema: `pipeline/playbook_db.py` (every table has a comment).

```
boards (board_id PK, team_id, title, map, side atk|def|both, round_type any|pistol|eco|force|full,
        status idea|practising|ready, notes, checklist JSON, layer_opacity, position, created_at, updated_at)
  1 ──< board_items    (board_id, item_id) PK, position, kind agent|utility|arrow|text|zone,
  │                     x, y (minimap 0-1) | points JSON [[x, y], ...], props JSON (agent/team/util/radius/colour/text...)
  1 ──< board_evidence (evidence_id PK, board_id, position, type habit|utility|weapons|first_contact|match_round|map,
                        title, stat, sample, route '#/team/79/utility?...', layer JSON (how to redraw it), layer_on)
```

```sql
-- every board with how much evidence backs it (DataGrip, read-only, on pipeline/out/playbook.duckdb)
SELECT b.team_id, b.title, b.map, b.status, count(e.evidence_id) AS evidence
FROM boards b LEFT JOIN board_evidence e USING (board_id)
GROUP BY ALL ORDER BY b.team_id, b.position;
```

## Caveats
- **Kept behaviours, on purpose (identical output):** the Utility tab counts casts GRID later took back
  (`ability_casts.undone`: 473 in valid maps, 386 with a supplement position) when the casting player is in scope, and its buy-phase flag uses the first end-of-buy signal
  (5 casts differ from the Match Viewer's clock after a GRID correction). Both match the numbers published before
  the database existed; changing them is a separate, visible decision.
- Positions are only known when something happens (no continuous tracking), and a cast position is where the
  caster **stood**, not where the utility landed.