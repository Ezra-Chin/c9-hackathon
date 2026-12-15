# Recon: VALORANT scouting tool for Cloud9

Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026, Category 1 (VALORANT).

A coach keeps a list of teams in the left sidebar ("My teams", saved in the browser; starts with Cloud9 and
Cloud9 GC) and can add any of the 160 teams in the data with "+ Add team". Clicking a team opens its full page:
- **Overview**: record, attack/defense round win %, map pool (win %, attack/defense round win %, usual comps),
  roster with most-played agents, recent results. Every number shows how many maps/rounds it rests on.
- **Utility**: where the team's sentinel or controller stands when using each ability, drawn on the minimap,
  with Map / Agent / Side / Ability filters.
- **Operator**: coming soon.

## Layout
- `pipeline/` Python scripts that read the GRID data and write small summary JSON files
  - `ingest.py` reads every match file, checks which maps are valid (see below) and builds a local cache
  - `build_teams.py` one overview file per team + the team list
  - `build_utility.py` utility setups per team / map / agent (single combo or `--batch`)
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
- `public-data/` (committed): only aggregates, i.e. counts, percentages, spot centres and a coarse 40x40 heatmap grid.
- `pipeline/out/` (git-ignored): the ingest cache, the per-map summaries and the validation report.
- `web/local-data/` (git-ignored): the individual cast positions for the "Dots" view. They are served only by
  `npm run dev` and are never copied into `npm run build`, so the public site shows the heatmap instead.

## Run
One-time setup:

    python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
    cd web && npm install && cd ..

Build the data (from this folder):

    .venv/bin/python pipeline/ingest.py                         # all 857 matches, ~5 min the first time, then cached
    .venv/bin/python pipeline/build_teams.py                    # team list + overviews, a few seconds
    .venv/bin/python pipeline/build_utility.py --batch --all    # utility for every team, ~35 s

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
- Game position to minimap: `img_x = game_y * xMultiplier + xScalarToAdd`, `img_y = game_x * yMultiplier + yScalarToAdd`
  (x and y are swapped; checked by drawing callouts and casts on the real Haven minimap).

## Match Viewer (one game, round by round)
Open a team, then the **Match Viewer** tab. Pick a match and a map, then step through the rounds on the real minimap:
- **Round strip**: every round, coloured won/lost for the team you're scouting from, with the side (ATK/DEF). "All rounds" puts the whole game on one map.
- **Layers**: Utility (every ability cast, colour = agent, circle = your team, diamond = opponent, arrow = aim), First contact (first kill + who was involved in the 5 s before + utility in the 10 s before), All kills, Spike (plant/defuse/explosion).
- **Agent toggles**, a **round story** timeline (click a line to highlight it on the map), a **time slider** with play button, and a details card for whatever you click.
- Honest limits: positions are only known when something happens (no continuous tracking), and a utility dot is where the caster stood, not where it landed.

**Licence:** this is per-event data, so it never goes in git or in the public site. The pipeline writes it to `web/local-data/match/` (git-ignored) and only `npm run dev` serves it. The public build shows a "Match Viewer runs locally with the GRID data" message instead.

    # all Cloud9 (79) + Cloud9 GC (3429) matches (~3 min), or pass series ids
    .venv/bin/python pipeline/build_match.py
    .venv/bin/python pipeline/build_match.py 2972883 2972913
    .venv/bin/python pipeline/build_match.py --team 1234     # any other team
