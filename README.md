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
