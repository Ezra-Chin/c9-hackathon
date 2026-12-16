# Recon: VALORANT scouting tool for Cloud9

Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026, Category 1 (VALORANT).

A coach keeps a list of teams in the left sidebar ("My teams", saved in the browser; starts with Cloud9 and
Cloud9 GC) and can add any of the 160 teams in the data with "+ Add team". Clicking a team opens its page, with a
top nav bar and breadcrumbs (e.g. `Cloud9 GC › Matches › vs HIMMERS › Map 1: Abyss › Round 7`):
- **Overview**: record, attack/defense round win %, 4 automatic **top habits** (best/worst map, side lean + pistols,
  first contact, the most predictable utility setup; each with its sample and a link), map pool, roster, recent results.
- **Matches**: the full match history (date, event/stage, opponent, series score, every map's score from this team's
  side). Click a match for its page: map tabs, the round-by-round **Match Viewer**, and a **Utility** view with every
  ability cast in that game (team / opponent toggle, agent, ability, side, timing and round-range filters, dots or
  heatmap, top spots) plus a "see across all games" link into the Utility tab. Viewer + match utility run locally only.
- **Maps**: one page per map: record, attack/defense %, pistols, comps, every result on that map, and **first contact**
  (where this team's first kills and first deaths happen, % won, round win % after winning/losing it).
- **Players**: per player, agent first: maps, agents, K/D/A, KPR, ADR, ACS (estimate), first kills/deaths, Op kills and
  Op buy rate; click a player for a per-map table.
- **Utility**: where the team's sentinel or controller stands when using each ability, across all games
  (Map / Agent / Side / Ability filters; `?map=haven&agent=cypher` in the URL preselects). Two more filters:
  **Matches** = All matches | Last match on this map | Custom (tick games: date, opponent, score, W/L), and
  **Round type** = All | Pistol | Eco | Force | Full buy (see "Round types" below). Every number, the heatmap and the
  top spots follow both, with the sample shown ("Full buy: 58 Trapwire casts over 24 defense rounds"). The match
  scope is in the URL (`&scope=last` or `&games=2972883_1,2972913_1`) and works on the public site too.
- **Operator**: Op kills by player and side, first-blood share, timing (0-20 s / 20-40 s / 40 s+), Op buy rate per
  side and map, and a kill map per map. Filters: player, side, map, plus **"First kills only"** (only Op kills that
  opened the round; the sample is always shown, e.g. "16 first kills of 55 Op kills"). The map toggles between
  **Heatmap** (shooter spot or victim spot) and **Pinpoint** (one marker per kill: where the Op player shot from, a
  thin line, where the victim was; hover for agent, victim, round, time, side, first kill; click opens the round).
  Pinpoints run locally only; the public site shows the heatmap.
- **Counter-Strat**: coming soon.

Every view has its own URL, so back/forward, reload and sharing a link all work:

    #/team/3429/matches                          match history
    #/team/3429/matches/2972936/2?r=7            match page, map 2, round 7
    #/team/3429/matches/2972936/2/utility        all utility in that map
    #/team/3429/maps/haven                       one map (add ?side=attacker / defender)
    #/team/3429/players/174466                   one player
    #/team/3429/utility?map=haven&agent=cypher   utility tab, prefiltered
    #/team/3429/utility?map=haven&agent=cypher&scope=last            only the last game on Haven
    #/team/3429/utility?map=haven&agent=cypher&games=2972924_2,2972883_1   a custom pick of games
    #/team/3429/operator?map=lotus               Operator tab on one map
    #/team/3429/operator?fb=1&view=heat&pos=victim   first kills only, heatmap of where the victims were

## Layout
- `pipeline/` Python scripts that read the GRID data and write small summary JSON files
  - `ingest.py` reads every match file, checks which maps are valid (see below) and builds a local cache
  - `build_teams.py` one overview file per team + the team list
  - `build_utility.py` utility setups per team / map / agent (single combo or `--batch`)
  - `build_stats.py` players, first contact zones and Operator aggregates per team
  - `build_match.py` per-game round-by-round files for the Match Viewer (local only, see below)
  - `economy.py` round type (pistol / eco / force / full buy) per team per round; shared by the scripts above
  - `ref/` public valorant-api.com data (minimaps, coordinate conversion, callouts, agent roles and icons)
- `public-data/` the summary JSON files the website reads (aggregates only, no raw data)
- `web/` the website (React + TypeScript, Vite)
- `design/` the original design mockup

## What counts as one match
One match = one GRID series = its events file `events_{seriesId}_grid.jsonl.zst` (required) plus its ability
supplement `{seriesId}.jsonl.zst` (optional; without it there's no utility map). Inside a match:
Series -> Map -> Round -> Events.

A **map** is only used if it has: both team IDs, the map name, a winner and both teams' sides for every round,
all players with their agents, kill events, and the buy-phase snapshot; and its final score has to be a real
finished VALORANT score. Restarted maps that GRID rolled back are skipped. (One round that GRID started but never
finished is dropped with a warning instead of losing the whole map.) Every skipped map and the reason is in
`pipeline/out/validation_report.md`.

`ingest.py` is built around `ingest_series(events_path, supplement_path=None)`, which only needs the match files
themselves. The pre-loaded data is that function run over a folder of 857 files, so a later "upload a match"
feature can call the same function.

## Data
The GRID data is NOT in this repo (its license forbids sharing it). Clone it next to this folder:
`git clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../grid-data`

What gets committed vs. not:
- `public-data/` (committed): only aggregates, i.e. counts, percentages, box-score stats, match results, spot / zone
  centres and a coarse 40x40 heatmap grid. `teams/` = overview + match history, `utility/` = utility setups,
  `stats/` = players, first contact and Operator.
- `pipeline/out/` (git-ignored): the ingest cache, the per-map summaries and the validation report.
- `web/local-data/` (git-ignored): per-event data: the individual cast positions for the "Dots" view, the Op kill
  positions for the Operator "Pinpoint" view (`operator/{teamId}.json`, written by `build_stats.py`) and the
  round-by-round Match Viewer files. They are served only by `npm run dev` and are never copied into
  `npm run build`, so the public site shows the heatmap / a "runs locally" message instead.

## Run
One-time setup:

    python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
    cd web && npm install && cd ..

Build the data (from this folder):

    .venv/bin/python pipeline/ingest.py                         # all 857 matches, ~5 min the first time, then cached
    .venv/bin/python pipeline/build_teams.py                    # team list + overviews, a few seconds
    .venv/bin/python pipeline/build_utility.py --batch --all    # utility for every team, ~1 min
    .venv/bin/python pipeline/build_stats.py                    # players / first contact / Operator, ~3.5 min first time, then ~10 s
    .venv/bin/python pipeline/build_match.py --all              # Match Viewer files for every match, ~7 min, ~300 MB (local only)

Smaller utility runs:

    .venv/bin/python pipeline/build_utility.py --batch --teams 79 3429             # Cloud9 + Cloud9 GC only
    .venv/bin/python pipeline/build_utility.py --team 3429 --map haven --agent cypher   # one combo, prints the numbers

`--batch` covers every map and every sentinel + controller agent the team played (Cypher, Killjoy, Chamber, Vyse,
Deadlock, Sage, Veto, Omen, Viper, Brimstone, Astra, Harbor, Clove, Miks). `ingest.py --series <id>` re-reads one
match; `--force` ignores the cache.

Start the website (then open http://localhost:5173):

    cd web && npm run dev

Production build (output in `web/dist/`): `cd web && npm run build`

## How the website gets the data
`web/src/data.ts` uses Vite's `import.meta.glob` on `public-data/` (the `@data` alias in `web/vite.config.ts`
points at `../public-data`):
- the team list, map and agent reference are bundled into the site;
- each team's overview, utility index (`public-data/utility/{teamId}/index.json`, which maps + agents exist) and
  utility files are emitted as separate JSON files and fetched only when that team is opened.

The dots are fetched from `/local/utility/{teamId}/...`, which a small dev-only plugin in `vite.config.ts` serves
from `web/local-data/`. If that file is missing the page falls back to the heatmap.

## Notes on the numbers
- Positions are where the player was **standing** when they used the ability, not where the utility ended up
  (the data doesn't record that). For controllers' smokes that can be far apart.
- "Setup" = cast during the buy phase or in the first 15 seconds of the round.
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
- Operator filters use small count tables in `public-data/stats/{team}.json` (`operator.cube`: kills per map x player
  x side x first-kill x timing bucket, per callout, 40x40 heatmap cells for shooter and victim spots, rounds held).
  "First kills only" doesn't change Op buy rates (holding an Op isn't a kill).
- Op buy rate = rounds where the player held an Operator when the buy phase ended (there are no "bought" events).
  Cloud9: 55 Op kills (49 by OXY, 16 first bloods); Cloud9 GC: 75 (58 by marceline, 25 first bloods).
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
"Bonus" is a sub-label, not a filter: round 2 / 14 after winning that half's pistol, on an eco or force buy (2,526
team-rounds). Every cast gets the **caster's team's** round type; casts from a remade round that GRID never finished
(dropped by ingest) are now left out (71 casts in 30 of 3,158 utility files; all other "All" numbers are unchanged).
The Match Viewer round strip shows each round's tag (PISTOL / ECO / FORCE / FULL) for the point-of-view team, and the
round header shows both teams' tags (hover for the average loadout).

## Match Viewer and match utility (one game)
Open a team → **Matches** → a match. Map tabs switch games (scores always from the scouted team's side).
- **Round by round**: round strip (won/lost for the point-of-view team, ATK/DEF), layers (Utility, First contact,
  All kills, Spike), agent toggles, a round story timeline, a time slider with play button and a details card. The
  round is in the URL (`?r=7`).
- **Utility**: every ability cast in that game for one team (toggle to the opponent), filtered by agent, ability, side,
  timing (setup = buy phase or first 15 s), round type (All / Pistol / Eco / Force / Full buy, with round counts) and
  round range, as dots (colour = agent) or a heatmap, with the top spots.
  "See … across all games →" opens the Utility tab for the same map and agent.
- Honest limits: positions are only known when something happens (no continuous tracking), and a utility dot is where
  the caster stood, not where it landed.

**Licence:** this is per-event data, so it never goes in git or in the public site. `build_match.py` writes it to
`web/local-data/match/` (git-ignored) and only `npm run dev` serves it. The match history list works everywhere (it's
results); on the public build the match page shows a "runs locally with the GRID data" message instead of the viewer.

    .venv/bin/python pipeline/build_match.py --all              # every match (857 series, ~7 min on 14 cores, ~300 MB)
    .venv/bin/python pipeline/build_match.py                    # just Cloud9 (79) + Cloud9 GC (3429)
    .venv/bin/python pipeline/build_match.py --team 1234        # one team
    .venv/bin/python pipeline/build_match.py 2972883 2972913    # specific series
