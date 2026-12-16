-- Recon: example queries for pipeline/out/recon.duckdb
-- Open the database in DataGrip / PyCharm (see docs/database.md), attach this file to the data source and
-- run a query with Ctrl+Enter. Every analytics query filters on games.valid and rounds.counted: that is
-- exactly the data the website's numbers are built from.

-- 1. Cypher trapwires on Haven for Cloud9 GC (team 3429), by side and the team's round type
SELECT c.side,
       tr.round_type,
       count(*)                                            AS trapwires,
       count(DISTINCT (c.game_id, c.round_number))         AS rounds_with_a_trapwire,
       round(100 * avg(c.in_buy_phase::INT), 1)            AS pct_in_buy_phase
FROM ability_casts c
JOIN games g          ON g.game_id = c.game_id
JOIN rounds r         ON r.game_id = c.game_id AND r.round_number = c.round_number
JOIN game_players gp  ON gp.game_id = c.game_id AND gp.player_id = c.player_id
JOIN team_rounds tr   ON tr.game_id = c.game_id AND tr.round_number = c.round_number AND tr.team_id = c.team_id
WHERE g.valid AND r.counted
  AND g.map = 'haven' AND c.team_id = '3429' AND gp.agent = 'cypher' AND c.ability = 'trapwire'
GROUP BY ALL
ORDER BY c.side, tr.round_type;

-- 2. Operator kills by player and patch (all teams), with first bloods
SELECT p.name                                   AS player,
       t.name                                   AS team,
       g.patch,
       count(*)                                 AS op_kills,
       count(*) FILTER (WHERE k.first_blood)    AS first_bloods
FROM kills k
JOIN games g    ON g.game_id = k.game_id
JOIN rounds r   ON r.game_id = k.game_id AND r.round_number = k.round_number
JOIN players p  ON p.player_id = k.killer_id
JOIN teams t    ON t.team_id = k.killer_team_id
WHERE g.valid AND r.counted AND k.weapon = 'operator' AND NOT k.team_kill
GROUP BY ALL
ORDER BY op_kills DESC
LIMIT 25;

-- 3. Box score per player for one team (K / D / A, ADR) from player_rounds
SELECT p.name,
       count(DISTINCT pr.game_id)                  AS maps,
       count(*)                                    AS rounds,
       sum(pr.kills) AS k, sum(pr.deaths) AS d, sum(pr.assists) AS a,
       round(sum(pr.damage) / count(*), 1)         AS adr
FROM player_rounds pr
JOIN games g        ON g.game_id = pr.game_id
JOIN rounds r       ON r.game_id = pr.game_id AND r.round_number = pr.round_number
JOIN game_players gp ON gp.game_id = pr.game_id AND gp.player_id = pr.player_id AND gp.agent IS NOT NULL
JOIN players p      ON p.player_id = pr.player_id
WHERE g.valid AND r.counted AND pr.team_id = '79'
GROUP BY ALL
ORDER BY maps DESC, k DESC;

-- 4. Win rate after winning / losing the first duel of the round, per map, for one team
SELECT g.map,
       count(*) FILTER (WHERE k.killer_team_id = '3429')                       AS first_kills,
       round(100 * avg(tr.won::INT) FILTER (WHERE k.killer_team_id = '3429'), 1) AS win_pct_after_fk,
       count(*) FILTER (WHERE k.victim_team_id = '3429')                       AS first_deaths,
       round(100 * avg(tr.won::INT) FILTER (WHERE k.victim_team_id = '3429'), 1) AS win_pct_after_fd
FROM kills k
JOIN games g        ON g.game_id = k.game_id
JOIN rounds r       ON r.game_id = k.game_id AND r.round_number = k.round_number
JOIN team_rounds tr ON tr.game_id = k.game_id AND tr.round_number = k.round_number AND tr.team_id = '3429'
WHERE g.valid AND r.counted AND k.first_blood
GROUP BY g.map
ORDER BY first_kills + first_deaths DESC;

-- 5. How often each round type happens, and how often a full buy beats an eco
SELECT tr.round_type,
       count(*)                                     AS team_rounds,
       round(100 * count(*) / sum(count(*)) OVER (), 1) AS pct
FROM team_rounds tr
JOIN rounds r USING (game_id, round_number)
JOIN games g  USING (game_id)
WHERE g.valid AND r.counted
GROUP BY ALL
ORDER BY team_rounds DESC;

SELECT round(100 * avg(us.won::INT), 1) AS full_buy_win_pct_vs_eco, count(*) AS rounds
FROM team_rounds us
JOIN team_rounds them ON them.game_id = us.game_id AND them.round_number = us.round_number AND them.team_id <> us.team_id
JOIN rounds r ON r.game_id = us.game_id AND r.round_number = us.round_number
JOIN games g  ON g.game_id = us.game_id
WHERE g.valid AND r.counted AND us.round_type = 'full' AND them.round_type = 'eco';

-- 6. When Cloud9 (79) plants the spike, per map (seconds after the barriers dropped)
SELECT g.map,
       CASE WHEN s.round_time_s < 40 THEN '0-40 s' WHEN s.round_time_s < 70 THEN '40-70 s' ELSE '70 s+' END AS plant_time,
       count(*) AS plants
FROM spike_events s
JOIN games g  ON g.game_id = s.game_id
JOIN rounds r ON r.game_id = s.game_id AND r.round_number = s.round_number
WHERE g.valid AND r.counted AND s.event = 'plant' AND s.team_id = '79'
GROUP BY ALL
ORDER BY g.map, plant_time;

-- 7. Why maps were skipped (the validation report, from the database)
SELECT message, count(*) AS maps
FROM validation_log
WHERE level = 'skipped'
GROUP BY message
ORDER BY maps DESC;

-- 8. What opens the fighting: weapon / ability of each round's first damage event (damage_events is per event)
SELECT source, count(*) AS rounds
FROM (SELECT d.source,
             row_number() OVER (PARTITION BY d.game_id, d.round_number ORDER BY d.occurred_at, d.damage_no) AS i
      FROM damage_events d
      JOIN games g  ON g.game_id = d.game_id
      JOIN rounds r ON r.game_id = d.game_id AND r.round_number = d.round_number
      WHERE g.valid AND r.counted)
WHERE i = 1
GROUP BY source
ORDER BY rounds DESC
LIMIT 15;
