# Recon: VALORANT scouting tool for Cloud9

Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026, Category 1 (VALORANT).

## Layout
- `pipeline/` Python scripts that read the GRID data and write small summary JSON files
- `public-data/` the summary JSON files the website reads (aggregates only, no raw data)
- `web/` the website (React + TypeScript, Vite)
- `design/` the original design mockup

## Data
The GRID data is NOT in this repo (its license forbids sharing it). Clone it next to this folder:
`git clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../grid-data`

## Run
    python3 -m venv .venv && .venv/bin/pip install -r pipeline/requirements.txt
    cd web && npm install && npm run dev
# c9-hackathon

## Match Viewer (one game, round by round)
Pick a match and a map, then step through the rounds on the real minimap:
- **Round strip**: every round, coloured won/lost for the team you're scouting from, with the side (ATK/DEF). "All rounds" puts the whole game on one map.
- **Layers**: Utility (every ability cast, colour = agent, circle = your team, diamond = opponent, arrow = aim), First contact (first kill + who was involved in the 5 s before + utility in the 10 s before), All kills, Spike (plant/defuse/explosion).
- **Agent toggles**, a **round story** timeline (click a line to highlight it on the map), a **time slider** with play button, and a details card for whatever you click.
- Honest limits: positions are only known when something happens (no continuous tracking), and a utility dot is where the caster stood, not where it landed.

**Licence:** this is per-event data, so it never goes in git or in the public site. The pipeline writes it to `web/local-data/match/` (git-ignored) and only `npm run dev` serves it. The public build shows a "Match Viewer runs locally with the GRID data" message instead.

    # all Cloud9 (79) + Cloud9 GC (3429) matches (~3 min), or pass series ids
    .venv/bin/python pipeline/build_match.py
    .venv/bin/python pipeline/build_match.py 2972883 2972913
    cd web && npm run dev     # then open e.g. http://localhost:5173/#mv=2972883_1&r=3
