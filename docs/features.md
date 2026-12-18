# Recon features, tab by tab

![Players tab: agent first, then player](screenshots/players.png)

A coach keeps a list of teams in the left sidebar ("My teams", saved in the browser; starts with Cloud9 and
Cloud9 GC) and can add any of the 160 teams in the data with "+ Add team". Clicking a team opens its page, with a
top nav bar and breadcrumbs (e.g. `Cloud9 GC › Matches › vs HIMMERS › Map 1: Abyss › Round 7`):
- **Patch filter** (next to the team name: `Cloud9 GC  [Patches: All ▾]`): lists only the patches this team played,
  grouped by big patch (10.x / 11.x / 12.x / 13.x), with a checkbox per patch (`12.07 · 5 maps`), one per big patch
  (ticks all of its patches), **All patches** (default) and **Clear**. The button says what's picked (`All`, `12.x`,
  `12.07, 12.08`, `3 patches`). It filters **every tab** (overview stats, habit cards, map pool, comps, roster,
  match list, map pages incl. first contact, players, utility, Weapons for every gun), and sample-size lines start with
  e.g. "12.x only:". It lives in the URL (`?patches=12.07,12.08`, left out for all) and stays on when switching tabs.
  A team with a single patch still gets the menu, with one option.
- **Overview**: record, attack/defense round win %, 4 automatic **top habits** (best/worst map, side lean + pistols,
  first contact, the most predictable utility setup; each with its sample and a link), map pool, roster, recent results.
- **Matches**: the full match history (date, **patch**, event/stage, opponent, series score, every map's score from this
  team's side). Sort by **Date** (default) or **Patch**, and optionally **group by big patch** (`?sort=patch&group=patch`).
  The match page shows the patch in its header and on every map tab (and the Match Viewer shows the game's patch). Click a match for its page: map tabs, the round-by-round **Match Viewer**, and a **Utility** view with every
  ability cast in that game (team / opponent toggle, agent, ability, side, timing and round-range filters, dots or
  heatmap, top spots) plus a "see across all games" link into the Utility tab. Viewer + match utility run locally only.
- **Maps**: one page per map: record, attack/defense %, pistols, comps, every result on that map, and **first contact**
  (where this team's first kills and first deaths happen, % won, round win % after winning/losing it; by side and
  round type: All / Pistol / Eco / Force / Full buy / Bonus, `?fcrt=`). The spike panel has the same round types (`?rt=`).
- **Players**: per player, agent first: maps, agents, K/D/A, KPR, ADR, ACS (estimate), first kills/deaths, Op kills and
  Op buy rate; click a player for a per-map table.
- **Utility**: where the team's player on each agent stands when using each ability, across all games
  (Map / Agent / Side / Ability filters; `?map=haven&agent=cypher` in the URL preselects). Two more filters:
  **Matches** = All matches | Last match on this map | Custom (tick games: date, patch, opponent, score, W/L), and
  **Round type** = All | Pistol | Eco | Force | Full buy (see [Round types](methodology.md#round-types-pistol--eco--force--full-buy)). Every number, the heatmap and the
  top spots follow both, with the sample shown ("Full buy: 58 Trapwire casts over 24 defense rounds"). The match
  scope is in the URL (`&scope=last` or `&games=2972883_1,2972913_1`). With the patch
  filter on, only games on those patches count: "Last match" = the last one on the selected patches, the Custom list
  only shows matching games, and map + agent options only show combos played on them.
- **Weapons** (was "Operator"): a **gun picker** at the top (Operator | Odin | Outlaw | Marshal, default Operator; the
  list comes from `WEAPONS` in `pipeline/queries/stats.py`, so adding the Judge is one line there + restarting Recon). Every gun
  gets the same page: kills by player and side, first-blood share, timing (0-20 s / 20-40 s / 40 s+), hold rate per
  side and map (who held that gun when the buy phase ended), and a kill map per map. Filters: player, side, map, plus
  **"First kills only"** (only kills that opened the round; the sample is always shown, e.g. "16 first kills of 55
  Operator kills"). The patch filter applies to every gun (numbers, gun picker counts, heatmaps and pinpoints; the
  sample line then starts with e.g. "10.x only:"). The map toggles between
  **Heatmap** (shooter spot or victim spot) and **Pinpoint** (one marker per kill: where the shooter shot from, a
  thin line, where the victim was; hover for agent, victim, round, time, side, first kill; click opens the round).
  Pinpoints are per-event data, read from the local database (never published).
- **Playbook** (replaces the old "Counter-Strat (soon)" tab; `#/team/{id}/counter` still opens it): the coach's own
  counter-strategy boards against this team. See [Playbook](#playbook-your-own-counter-strat-boards) below.

Every view has its own URL, so back/forward, reload and sharing a link all work:

    #/team/3429/matches                          match history
    #/team/3429/matches/2972936/2?r=7            match page, map 2, round 7
    #/team/3429/matches/2972936/2/utility        all utility in that map
    #/team/3429/maps/haven                       one map (add ?side=attacker / defender)
    #/team/3429/players/174466                   one player
    #/team/3429/utility?map=haven&agent=cypher   utility tab, prefiltered
    #/team/3429/utility?map=haven&agent=cypher&scope=last            only the last game on Haven
    #/team/3429/utility?map=haven&agent=cypher&games=2972924_2,2972883_1   a custom pick of games
    #/team/3429/weapons?map=lotus                Weapons tab (Operator) on one map
    #/team/3429/weapons?gun=odin&map=lotus       same for the Odin (gun=operator|odin|outlaw|marshal)
    #/team/3429/weapons?fb=1&view=heat&pos=victim    first kills only, heatmap of where the victims were
    #/team/3429/operator                         old link, still works (opens Weapons)
    #/team/3429/maps?patches=12.07,12.08         any team view, counting only those patches
    #/team/79/matches?sort=patch&group=patch     match list sorted by patch, grouped by big patch
    #/team/79/playbook                           the Playbook (opens the first board)
    #/team/79/playbook/b_3f9a1c2d7e              one board in the editor
    #/team/79/playbook/print                     every board of the team as a printable page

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

**Licence:** this is per-event data, so it never goes in git. The local API works each game out from the database
when it is opened (`pipeline/queries/match.py`, ~50 ms) and sends it only to the browser on the same computer. Every
finished game in the database can be replayed, including uploaded matches.

## Playbook: your own counter-strat boards
Recon doesn't invent the strategy. The Playbook gives the coach a drawing board on the real minimap per opponent,
keeps the boards on this computer and puts Recon's numbers next to them, each with its sample size.

- **Board list** (left): every board against this team, in the coach's order (↑ ↓ to move), searchable (title +
  notes) and filterable by map, side and status. **+ New board**, **⧉** duplicate (drawing + evidence too), **×**
  delete (asks first).
- **Editor** (middle): the map's minimap (map picker: the team's map pool first, with how often they played it),
  **We play** Attack / Defense / Both sides, a callouts toggle, and the tools:
  **Select/move (V)**, **Agent (A)** (blue ring = us, red ring = them; their most played comp on that map is offered
  first), **Utility (U)** (smoke, flash, molly, wall, trap, recon, other; size and wall angle adjustable),
  **Arrow (R)** (click points, double-click / Enter to finish; solid = move, dashed = fake / rotate),
  **Text (T)**, **Zone (Z)** (polygon with an optional label), **Eraser (E)** (click or drag over shapes),
  **undo / redo** (Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z, 100 steps), **Clear** (undoable). Del deletes the selected shape,
  Esc cancels / deselects. Clicking a shape with Select opens a small inspector (team, kind, size, colour, text).
- **Right panel**: title, status (**Idea / Practising / Ready**), round type (Any / Pistol / Eco / Force / Full buy),
  notes (markdown-lite: `- bullets`, `**bold**`), a practice checklist, and the **evidence** list.
- **Autosave**: every change is saved a moment later ("✓ Saved 15:42 · on this computer"). If the file is held by
  DataGrip the badge says so and Recon retries on its own; leaving the board saves what's left.
- **+ Playbook** buttons put what the coach is looking at on a board: Overview **habit cards**, the **Utility** map,
  the **Weapons** kill map, a map page (record) and its two **first contact** maps, and a **Match Viewer** round.
  A picker lists this team's boards on that map (others greyed below) or creates a new one. The evidence keeps the
  stat and the sample as shown at that moment (patch filter included, e.g. "12.x only: ...") and the view's URL, so
  **Open →** goes back to exactly that view with its filters (the Utility tab now keeps side, ability and round type
  in the URL for this: `&side=attacker&ability=trapwire&rt=full`). A Match Viewer round is marked "one example,
  not a habit".
- **Data layers**: evidence from Utility, Weapons, first contact and the habit cards that point at one of them can
  be drawn **under** the drawing ("Show on map"): the same heatmap as that tab with its top 3 spots numbered, worked
  out with the same filters. One opacity slider fades all layers. Layers from another map are greyed out.
- **Export PNG**: one 1500 x 1000 image (map + layers + drawing, title, tags, notes, checklist, evidence).
- **Export playbook** (`#/team/{id}/playbook/print`): a cover page with the list of boards, then one board per page
  (map, plan, checklist, evidence with samples). Print → Save as PDF, with "Background graphics" on.
- Boards live in **`pipeline/out/playbook.duckdb`**, a separate file from the match database: `make db` never
  touches it, it is git-ignored, and it holds no GRID data (see [database.md](database.md#the-playbook-file-playbookduckdb)).

## Upload match
**⬆ Upload match** in the sidebar adds a new match (one GRID series) to the local database:
- Pick the events file `events_<series id>_grid.jsonl.zst` (required; the unzipped `.jsonl` works too) and, optionally,
  the ability supplement `<series id>.jsonl.zst` (without it the match counts everywhere except the Utility tab).
- Recon checks every map with the same rules as the starter data (`ingest.load_one`, see
  [methodology.md](methodology.md)) and loads the match in one go. A file that isn't GRID match data, or a supplement
  for another match, is refused with a plain-English reason and nothing changes.
- Already loaded? The app asks before replacing it.
- The report lists the teams (brand-new ones flagged **NEW TEAM**, with an Open link that also adds them to My teams),
  every map loaded or skipped (with the reasons), rounds and patch, with a replay link per map.
- Every page updates at once without a reload: sidebar, Add team list, patch picker, match history, all tabs.
- The files are kept in `pipeline/out/uploads/` (git-ignored), so `make db` can rebuild the database with them.

See [data.md](data.md) for what data is built locally and why none of it is committed, and [methodology.md](methodology.md) for how each number is made.
