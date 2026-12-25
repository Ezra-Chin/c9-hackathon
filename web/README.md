# Recon web app

The Recon website: React + TypeScript, built with Vite. Every number comes from Recon's **local API**
(`../pipeline/api.py`), which works it out live from the DuckDB database on this computer; the dev server passes
`/api/...` on to it (`vite.config.ts`). Without the API the site shows "Start Recon with make dev". See the
[root README](../README.md) for what Recon is and how the data is loaded.

```bash
npm install
npm run dev         # API (127.0.0.1:8787) + website (http://localhost:5173) together; Ctrl+C stops both
npm run dev:web     # only the website (when the API already runs, e.g. PyCharm's "Recon: API")
npm run api         # only the API
npm run check       # type-check (tsc -b) + lint (oxlint)
npm run check:patches   # with Recon running: every patch added up == the All numbers, for every team
npm run check:smoke     # with Recon running: key pages in headless Chrome (no error text, overflow, console errors)
                        # (RECON_URL=http://localhost:5176 for another port, CHROME=/path if Chrome isn't found)
npm run smoke           # the same smoke check on its OWN temporary Recon (no make dev needed); also part of make check
npm run build       # production build in dist/ (code only, no data); `make serve` serves it from the API
npm run preview     # serve the production build with Vite (needs the API running)
```

`npm run dev` is `scripts/dev.mjs`: it starts the API with the project's `.venv` Python (or reuses one that is
already answering) and Vite, and passes extra arguments to Vite (`npm run dev -- --port 5176`). Another API port:
`RECON_API_PORT=8788 npm run dev`.

`npm run smoke` (= `make smoke`, run at the end of `make check`) is `scripts/smoke-run.mjs`: it asks the OS for two free
ports (never 8787 / 5173, so a running `make dev` is left alone), starts `scripts/dev.mjs` on them with
`RECON_PLAYBOOK_DB` pointed at a temporary copy of `pipeline/out/playbook.duckdb` (your boards are never touched),
waits for `/api/health` through Vite, runs `npm run check:smoke`, then stops everything it started, also when the
check fails or you press Ctrl+C, and exits with the check's code. About 50 s (3 teams × 9 tabs); `RECON_SMOKE_TEAMS=79`
narrows it. It prints one `[smoke] skipped: …` line and passes when there is no `pipeline/out/recon.duckdb` (or
`RECON_DB`) yet, no Chrome / Chromium (`CHROME=/path` points at one) or no `.venv`; `RECON_SMOKE=0 make check` skips
it on purpose.

## Where things are (`src/`)

| Folder | What's in it |
|---|---|
| `main.tsx`, `Root.tsx`, `App.tsx` | entry point (loads `/api/meta` first), app + Upload match modal, sidebar + team page shell |
| `lib/` | data loading from the API (`data.ts`: types, cache, `refreshData()` after an upload), URL routing and saved teams (`state.ts`), round types (`economy.ts`), patch filter (`patch.ts`, `patchViews.ts`), callout label layout |
| `components/` | shared UI: sidebar, Upload match modal + report (`UploadMatch.tsx`), "start Recon" / "no data" pages, minimap, heatmap, map card, callout labels, round-type filter, patch picker |
| `features/team/` | team page with tab bar, Overview tab, "top habits" cards |
| `features/matches/` | Matches tab, match page, round-by-round Match Viewer and per-game utility |
| `features/maps/` | Maps tab (one page per map, first contact) |
| `features/players/` | Players tab |
| `features/utility/` | Utility tab and its match-scope maths (`utilityScope.ts`) |
| `features/weapons/` | Weapons tab (Operator, Odin, Outlaw, Marshal: heatmap and pinpoint views) |
| `styles/` | global styles (`features/matches/match.css` holds the Match Viewer styles) |
