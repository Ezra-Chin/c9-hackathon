# Recon web app

The Recon website: React + TypeScript, built with Vite. It reads the summary JSON in `../public-data/`
(through the `@data` alias in `vite.config.ts`), which is built locally by `make data` and never committed; without
it the site shows a "run make data first" page. See the [root README](../README.md) for what Recon is and
how the data is made.

```bash
npm install
npm run dev         # http://localhost:5173, also serves ../web/local-data at /local (dev only)
npm run check       # type-check (tsc -b) + lint (oxlint)
npm run build       # production build in dist/ (aggregates only, never local-data)
npm run preview     # serve the production build
```

## Where things are (`src/`)

| Folder | What's in it |
|---|---|
| `main.tsx`, `App.tsx` | entry point, sidebar + team page shell |
| `lib/` | data loading (`data.ts`), URL routing and saved teams (`state.ts`), round types (`economy.ts`), callout label layout |
| `components/` | shared UI: sidebar, minimap, heatmap, map card, callout labels, round-type filter |
| `features/team/` | team page with tab bar, Overview tab, "top habits" cards |
| `features/matches/` | Matches tab, match page, round-by-round Match Viewer and per-game utility |
| `features/maps/` | Maps tab (one page per map, first contact) |
| `features/players/` | Players tab |
| `features/utility/` | Utility tab and its match-scope maths (`utilityScope.ts`) |
| `features/operator/` | Operator tab (heatmap and pinpoint views) |
| `styles/` | global styles (`features/matches/match.css` holds the Match Viewer styles) |
