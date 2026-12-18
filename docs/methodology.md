# How the numbers are made

Everything below is computed by the Python scripts in [`pipeline/`](../pipeline) from GRID's official VALORANT match data. Where a number is an estimate or a judgement call, it says so.

## What counts as one match
One match = one GRID series = its events file `events_{seriesId}_grid.jsonl.zst` (required) plus its ability
supplement `{seriesId}.jsonl.zst` (optional; without it there's no utility map). Inside a match:
Series -> Map -> Round -> Events.

A **map** is only used if it has: both team IDs, the map name, a winner and both teams' sides for every round,
all players with their agents, kill events, and the buy-phase snapshot; and its final score has to be a real
finished VALORANT score. Restarted maps that GRID rolled back are skipped. (One round that GRID started but never
finished is dropped with a warning instead of losing the whole map.) Every skipped map and the reason is in
`pipeline/out/validation_report.md`.

`ingest.py` is built around `read_series(events_path, supplement_path=None)`, which only needs the match files
themselves and returns the database rows for that match. The pre-loaded data is that function run over a folder of
857 files and loaded into DuckDB (`pipeline/out/recon.duckdb`, see [database.md](database.md)), so a later "upload a
match" feature can call the same function. Skipped maps are kept in the database (`games.valid = false`) but no
number on the site uses them.

## Notes on the numbers
- Positions are where the player was **standing** when they used the ability, not where the utility ended up
  (the data doesn't record that). For controllers' smokes that can be far apart.
- "Setup" = cast during the buy phase or in the first 15 seconds of the round.
- Patch = the game version GRID reports for that map (`titleVersion` in the feed, e.g. 12.07; `meta/games.csv` as a
  fallback). All 2,046 valid maps have one (big patches: 10.x 795, 11.x 521, 12.x 685, 13.x 45 maps). The patch filter
  adds up per-patch counts, so a filtered page uses the same formulas as the full one; with every patch ticked the
  numbers are identical (checked by `npm run check:patches`).
- Spots = casts within about 3.5 m of each other, named after the nearest valorant-api.com callout.
- Round win % = rounds won on that side / rounds played on that side. Pistols = rounds 1 and 13.
- Fewer than 3 maps on a map card, or fewer than 5 rounds on a side in the Utility tab, gets a small-sample warning.
- First contact = the round's first kill. Its position is this team's player (the killer if they won it, the victim if
  they lost it), grouped by nearest callout ("zones").
- K / D / A, damage and first kills come from every kill and damage event. Checked against GRID's own end-of-map
  scoreboard on 40 random matches: 896 of 911 player-maps match exactly; the others have 1-2 fewer deaths (deaths to
  the spike or a fall aren't kill events).
- ACS is an estimate (Riot's formula isn't public): damage + 150/130/110/90/70 per kill depending on how many enemies
  were alive + 50 per extra kill in a round + 25 per assist, divided by rounds.
- Weapons tab filters use small count tables in the team's stats (`/api/stats/{team}`, `weapons.{gun}.cube`, one per gun:
  kills per map x player x side x first-kill x timing bucket, per callout, 40x40 heatmap cells for shooter and victim
  spots, rounds held). "First kills only" doesn't change hold rates (holding a gun isn't a kill).
- Gun names are GRID's weapon ids, the same in kill events (`weaponKills`) and inventory items: `operator`, `odin`,
  `outlaw`, `marshal`, `judge`. A few % of kills carry no weapon and count for no gun.
- Hold rate (Op buy rate for the Operator) = rounds where the player held that gun when the buy phase ended (there are
  no "bought" events).
  Cloud9: 55 Op kills (49 by OXY, 16 first bloods); Cloud9 GC: 75 (58 by marceline, 25 first bloods).
  Odin: Cloud9 3 kills (mitch 2, v1c 1, no first bloods); Cloud9 GC 9 (marceline 8, 2 first bloods).
- Player page "Every gun": "Rounds as main" = rounds the gun was their main gun at buy end (the priciest gun held, so a
  sidearm next to a primary doesn't count; a Shorty carried with a Vandal is a sidearm round). "Kills / round" = kills
  with it in those rounds per such round, shown as "–" under 5 such rounds or when most of its kills came in other
  rounds (carried as a sidearm, or picked up mid-round).
- Overview "top habits" only make a claim when the numbers allow it: best/worst map needs 3+ games, a side lean needs a
  5-point gap and 48+ rounds per side, the utility habit needs 15+ defense casts that are mostly set up early.
- Utility match scope: each utility file also holds per-game cells (`games`, `zones`, `per_game`: per game x ability
  x side x round type: casts, buy-phase / setup casts, rounds with a cast, 40x40 heatmap cell counts and counts per
  nearest callout). The browser adds them up for the chosen games, so summing every game gives exactly the "All
  matches" numbers (checked on all 3,158 files). For a game selection, top spots are grouped by nearest callout and
  drawn at the callout's public position, so no single cast position is published. "All matches" spots still use
  the ~3.5 m clusters; a cluster centre from fewer than 3 casts is snapped to a coarse 5% grid.
- Minimap callout labels are placed without overlaps: sites / mains / mid / spawns first, then shorter names; a label
  that would cover another is nudged up, down or sideways, or hidden (Pearl's "Defender Side Records" vs "B Tower").
- Game position to minimap: `img_x = game_y * xMultiplier + xScalarToAdd`, `img_y = game_x * yMultiplier + yScalarToAdd`
  (x and y are swapped; checked by drawing callouts and casts on the real Haven minimap).

## Round types (pistol / eco / force / full buy)
`pipeline/economy.py` labels every round for each team from GRID's full snapshot at the end of the buy phase
(`round-ended-freezetime`): each player's `loadoutValue` = what the gear they hold is worth (guns + shields +
abilities, including a gun a teammate dropped). Missing values fall back to an inventory price list (never needed so
far: 0 of 83,738 team-rounds).

| Round type | Rule (average loadout per player) | Share of all team-rounds |
|---|---|---|
| Pistol | rounds 1 and 13 (overtime rounds are never pistols) | 9.8% |
| Eco | under 1,000 (pistols / Shorty, maybe light shields) | 4.8% |
| Force | 1,000 – 3,899 (SMGs, Sheriffs + shields, Bulldogs, rifles without full shields, mixed buys) | 18.8% |
| Full buy | 3,900+ (rifle or Op + heavy shields for most of the team) | 66.6% |

The cut-offs follow the usual stats-site bands (vlr.gg: eco under 5k, full buy 20k+ team loadout) and sit where the
real distribution is quiet: there is a clear dip at 1,000-1,200 between saves and half buys, and full buys pile up from
~3,900 to 6,000. Real full saves are rare in pro play (teams half-buy instead), so eco is ~5%, not 10-20%.
**Bonus** is an extra flag on top of the type: a team's round 3 / 15 when it won that half's pistol (1 / 13) **and**
the conversion round after it (2 / 14). Queries work it out from the round winners (`economy.BONUS_SQL`), so older
databases get it right too. 3,450 bonus team-rounds (84% of the 4,089 pistol wins convert): 52% full buy, 48% force,
no ecos (median 3,930 a player), won 43%. The Utility tab and the map page (spike, first contact) filter by it.
Every cast gets the **caster's team's** round type; casts from a remade round that GRID never finished
(dropped by ingest) are now left out (71 casts in 30 of 3,158 utility files; all other "All" numbers are unchanged).
The Match Viewer round strip shows each round's tag (PISTOL / ECO / FORCE / FULL) for the point-of-view team, and the
round header shows both teams' tags (hover for the average loadout).

## League baselines and key findings
Code: `pipeline/queries/baseline.py`, `insights.py`, served at `/api/insights/{team}?patches=`.
- **League baseline** = the same rate over every team's rounds in the database on the same map / side / agent and the
  same patch selection (this team included; it is a small part of it).
- Each **key finding** is "k of n" for the team vs that baseline, with a two-sided exact binomial test. It is kept only
  if the gap is 6+ points and it passes a confidence rule: high = p < 0.001 with n ≥ 30, medium = p < 0.01 with
  n ≥ 20, low = p < 0.05 with n ≥ 15. Ranked by `min(12, -log10 p) × (0.5 + |gap| / 20)`, so a big gap on a big
  sample leads. The Overview shows the 3 strongest of different kinds; the rest are one click away.
- Utility setup findings count **rounds** (a setup cast in the buy phase or the first 15 s, once per round), not casts.
- **Best / weakest map** is ranked by the 95% Wilson interval of the map win rate (best = highest lower bound,
  weakest = lowest upper bound, 3+ maps), so 10-4 beats 3-1. `web/src/features/team/mapRank.ts`.
- The Overview **habit cards** are ordered by the same idea (|z| vs a baseline × gap; `habitScore.ts`); cards that are
  not significant or rest on a small sample go last with a "weak evidence" tag.

## Spike: plants, post-plant, retakes
Code: `pipeline/queries/spike.py`, `/api/spike/{team}?patches=&rt=`. A plant's **site** is the nearest A / B / C
callout to where the spike went down. Post-plant win = attack rounds won after planting; retake win = defense rounds
won after the opponent planted (defuse or full wipe before the explosion). Both overall and per site, each next to every
team's rate on the same map, patches and round type. Plant spots are shown only as a coarse 40×40 heatmap and callout
zones (zone centres from fewer than 3 plants snapped to a 5% grid).

## Aggressive vs passive (Weapons tab)
Code: `pipeline/queries/aggression.py`. For every kill, *forward* = distance from the shooter's own spawn ÷ (distance
from own spawn + distance from the enemy spawn), using valorant-api.com's spawn callouts (0 = own spawn, 1 = enemy
spawn). A kill is **aggressive** when it is further forward than the median kill with the same gun on the same map and
side by every team (all patches), **passive** otherwise, so the league is 50/50 by definition and a player's share says
how far up they play compared with everyone else. A player or spot is labelled aggressive / passive at 65%+. Timing
buckets (0-20 s / 20-40 s / 40 s+ after the barriers drop) are compared with every team's kills with that gun on the
same maps and side, weighted by the player's kills per map. Why this method: it needs no hand-made zone table per map,
works for every map and gun, adapts to each map's geometry, and can be checked (half the league is aggressive).
Limit: "forward" is straight-line distance between spawns, so on maps with long flanks it is a rough proxy.

## Honest limits
- Positions are only known when something happens (an ability cast, a kill, damage, the spike); there is no
  continuous movement tracking.
- A utility dot is where the caster **stood**, not where the smoke / trap landed.
- ACS is an estimate and deaths can be 1-2 low (spike and fall deaths are not kill events), see above.
