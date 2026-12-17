// Sum check for the patch filter: for every team, adding up EVERY patch's slice (with the same code the
// website uses, src/lib/patchViews.ts + the Utility tab's per-game sums) must give the "All patches" numbers the
// API works out. Run from web/ while Recon runs (make dev):  npm run check:patches
// (asks the local API at RECON_API, default http://127.0.0.1:8787, for every team's files)
//
// Known, intended differences (not counted as failures):
//   - first-contact zone centres: recomputed as a count-weighted mean of rounded per-patch centres;
//     checked to within 0.06 (zones are drawn as numbered markers, never as exact positions).
//   - top-3 comps / top-8 zones: ties may come out in a different order, so they're compared as counts.

import { combineStats, combineTeam, filterHistory } from '../src/lib/patchViews'
import { scopedRounds, scopedSummary } from '../src/features/utility/utilityScope'
import type { StatsFile, TeamFile, UtilityEntry, UtilityFile, Side, WeaponBlock } from '../src/lib/data'

const API = (process.env.RECON_API ?? `http://127.0.0.1:${process.env.RECON_API_PORT ?? 8787}`).replace(/\/$/, '')
/** GET {API}/api/{path} as JSON (null on 404). */
async function get<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API}/api/${path}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return (await res.json()) as T
}
try {
  await get('health')
} catch {
  console.error(`Recon's local API isn't answering at ${API}: start Recon first (make dev), or set RECON_API.`)
  process.exit(1)
}

let checked = 0
const fails: string[] = []
const fail = (where: string, msg: string) => {
  if (fails.length < 60) fails.push(`${where}: ${msg}`)
  else if (fails.length === 60) fails.push('… (more failures cut)')
}
/** Deep compare a (summed) against b (pipeline All). `loose` = path patterns with a numeric tolerance. */
function same(where: string, a: unknown, b: unknown, path = '', loose: [RegExp, number][] = []): void {
  checked++
  if (typeof b === 'number' && typeof a === 'number') {
    const tol = loose.find(([re]) => re.test(path))?.[1] ?? 1e-9
    if (Math.abs(a - b) > tol) fail(where, `${path}: ${a} != ${b}`)
    return
  }
  if (b === null || typeof b !== 'object') {
    if (a !== b) fail(where, `${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`)
    return
  }
  if (Array.isArray(b)) {
    if (!Array.isArray(a) || a.length !== b.length) return fail(where, `${path}: length ${Array.isArray(a) ? a.length : typeof a} != ${b.length}`)
    b.forEach((x, i) => same(where, a[i], x, `${path}[${i}]`, loose))
    return
  }
  if (a === null || typeof a !== 'object') return fail(where, `${path}: missing`)
  for (const k of Object.keys(b)) same(where, (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, loose)
}

const teamIds = ((await get<{ teams: { id: string }[] }>('meta'))?.teams ?? []).map((t) => t.id)
const known: Record<string, string> = {}
let utilFiles = 0
let weaponBlocks = 0

for (const id of teamIds) {
  // ---------------- overview
  const team = (await get<TeamFile>(`teams/${id}`))!
  if (!team.by_patch || !team.patches) {
    fail(id, 'no by_patch / patches in team file')
    continue
  }
  const all = new Set(Object.keys(team.by_patch))
  same(`${id} patches`, team.patches.reduce((n, p) => n + p.maps, 0), team.sample.maps)
  const hist = filterHistory(team.history, all)
  const sumTeam = combineTeam(team, Object.values(team.by_patch), hist)
  const strip = (t: TeamFile) => ({
    sample: t.sample,
    record: t.record,
    rounds: t.rounds,
    agents: Object.fromEntries(t.agents.map((a) => [a.agent, a.picks])),
    roster: Object.fromEntries(t.roster.map((p) => [p.id, { maps: p.maps, last_seen: p.last_seen, agents: p.agents.map((a) => a.maps) }])),
    map_pool: Object.fromEntries(
      t.map_pool.map((m) => [m.map, { ...m, comps: m.comps.map((c) => c.count) }]),
    ),
    history: t.history.length,
  })
  same(`${id} overview`, strip(sumTeam), strip(team))

  // ---------------- stats: players, first contact, every gun on the Weapons tab
  const stats = await get<StatsFile>(`stats/${id}`)
  if (stats) {
    if (!stats.by_patch) fail(id, 'no by_patch in stats file')
    else {
      const sum = combineStats(stats, Object.values(stats.by_patch))
      const loose: [RegExp, number][] = [
        [/zones\.\w+\.(x|y)$/, 0.06],
      ]
      // top-8 zone lists compared by their counts (ties at the cut may pick another zone name)
      const fcStrip = (s: StatsFile) =>
        Object.fromEntries(
          Object.entries(s.maps).map(([mk, m]) => [
            mk,
            {
              maps: m.maps,
              rounds: m.rounds,
              ...Object.fromEntries(
                (['all', 'attacker', 'defender'] as const).map((sd) => {
                  const f = m[sd]
                  if (!f) return [sd, null]
                  const { zones, fk_zones, fd_zones, ...rest } = f
                  return [sd, { ...rest, zones: zones.map((z) => z.count), fk_zones: fk_zones.map((z) => z.count), fd_zones: fd_zones.map((z) => z.count) }]
                }),
              ),
            },
          ]),
        )
      same(`${id} stats.sample`, sum.sample, stats.sample)
      same(`${id} players`, Object.fromEntries(sum.players.map((p) => [p.id, p])), Object.fromEntries(stats.players.map((p) => [p.id, p])))
      same(`${id} first contact`, fcStrip(sum), fcStrip(stats), '', loose)
      // zone centres within tolerance, for zones that appear in both
      for (const [mk, m] of Object.entries(stats.maps))
        for (const sd of ['all', 'attacker', 'defender'] as const)
          for (const key of ['zones', 'fk_zones', 'fd_zones'] as const)
            for (const z of m[sd]?.[key] ?? []) {
              const s = sum.maps[mk]?.[sd]?.[key].find((x) => x.zone === z.zone)
              if (s) same(`${id} ${mk} ${sd} ${key}`, { c: s.count, x: s.x, y: s.y }, { c: z.count, x: z.x, y: z.y }, '', [[/\.(x|y)$/, 0.06]])
            }
      // every gun on the Weapons tab: the block's numbers + the count cubes themselves (row order free)
      const norm = (rows: (string | number)[][]) => Object.fromEntries(rows.map((r) => [JSON.stringify(r.slice(0, -1)), r[r.length - 1]]))
      const normHeld = (rows: (string | number)[][]) => Object.fromEntries(rows.map((r) => [JSON.stringify(r.slice(0, 3)), r.slice(3)]))
      const wStrip = (w: WeaponBlock) => ({
        kills: w.kills, first_bloods: w.first_bloods, rounds: w.rounds, held_rounds: w.held_rounds, held_pct: w.held_pct, by_side: w.by_side, timing: w.timing,
        players: Object.fromEntries(w.players.map((p) => [p.id, { ...p }])),
        maps: Object.fromEntries(Object.entries(w.maps).map(([k, m]) => [k, { kills: m.kills, rounds: m.rounds, held_rounds: m.held_rounds, held_pct: m.held_pct, by_side: m.by_side, heatmap: m.heatmap }])),
      })
      if (!stats.weapons) fail(id, 'no weapons in stats file')
      for (const [gun, o] of Object.entries(stats.weapons ?? {})) {
        const so = sum.weapons?.[gun]
        if (!so) {
          fail(id, `${gun}: missing after summing patches`)
          continue
        }
        weaponBlocks++
        same(`${id} ${gun}`, wStrip(so), wStrip(o))
        same(`${id} ${gun} cube`, { k: norm(so.cube.kills), s: norm(so.cube.spots), h: normHeld(so.cube.held) }, { k: norm(o.cube.kills), s: norm(o.cube.spots), h: normHeld(o.cube.held) })
        same(`${id} ${gun} aggression cube`, norm(so.cube.agg ?? []), norm(o.cube.agg ?? []))
        same(`${id} ${gun} heat maps`, Object.keys(so.cube.heat).sort(), Object.keys(o.cube.heat).sort())
        for (const mk of Object.keys(o.cube.heat)) same(`${id} ${gun} heat ${mk}`, norm(so.cube.heat[mk] ?? []), norm(o.cube.heat[mk]))
        if (id === '79' || id === '3429') {
          const top = o.players[0]
          known[`${id} ${gun}`] = `${o.kills} kills, ${o.first_bloods} FK, top ${top ? `${top.name} ${top.kills}` : '-'} (summed ${so.kills} kills, ${so.first_bloods} FK, top ${so.players[0] ? `${so.players[0].name} ${so.players[0].kills}` : '-'})`
        }
      }
    }
  }

  // ---------------- utility: every game has a patch; per-patch map counts add up; summing every game's cells == All
  const ix = await get<{ entries: UtilityEntry[] }>(`utility/${id}`)
  if (ix) {
    for (const e of ix.entries) {
      const where = `${id} utility ${e.file}`
      same(where, Object.values(e.patches ?? {}).reduce((n, k) => n + k, 0), e.maps)
      const u = (await get<UtilityFile>(`utility/${id}/${e.file}`))!
      utilFiles++
      const games = u.games ?? []
      if (games.some((g) => !g.patch)) fail(where, 'game without patch')
      const byPatch: Record<string, number> = {}
      for (const g of games) byPatch[g.patch ?? '?'] = (byPatch[g.patch ?? '?'] ?? 0) + 1
      same(where + ' patches', byPatch, e.patches ?? {})
      const keys = new Set(games.map((g) => g.key))
      for (const side of ['attacker', 'defender'] as Side[]) {
        same(where + ` rounds ${side}`, scopedRounds(games, keys, side, 'all'), u.sample.rounds[side] ?? 0)
        for (const [ab, sides] of Object.entries(u.abilities)) {
          const s = sides[side]
          if (!s) continue
          const t = scopedSummary(u, keys, ab, side, 'all', undefined)
          same(`${where} ${ab} ${side}`, { casts: t?.casts, rounds_with_cast: t?.rounds_with_cast, setup_pct: t?.setup_pct, buy_phase_pct: t?.buy_phase_pct, cells: t?.heatmap.cells },
            { casts: s.casts, rounds_with_cast: s.rounds_with_cast, setup_pct: s.setup_pct, buy_phase_pct: s.buy_phase_pct, cells: s.heatmap.cells }, '', [[/_pct$/, 0.051]])
          if (id === '3429' && u.map.name === 'Haven' && u.agent === 'cypher' && ab === 'trapwire' && side === 'defender')
            known['Cloud9 GC Haven Cypher defense trapwires'] = `${s.casts} casts over ${s.rounds} rounds (summed ${t?.casts} over ${t?.rounds})`
        }
      }
    }
  }
  if (id === '79' || id === '3429') {
    known[`${team.team.name} All`] = `${team.sample.maps} maps ${team.record.won}-${team.record.lost} (summed ${sumTeam.sample.maps} maps ${sumTeam.record.won}-${sumTeam.record.lost}); Haven ${team.map_pool.find((m) => m.map === 'haven')?.played ?? 0}`
    known[`${team.team.name} patches`] = team.patches.map((p) => `${p.patch}·${p.maps}`).join(', ')
  }
}

console.log(`${teamIds.length} teams, ${weaponBlocks} weapon blocks (team x gun), ${utilFiles} utility files, ${checked.toLocaleString()} values compared`)
for (const [k, v] of Object.entries(known)) console.log(`  ${k}: ${v}`)
if (fails.length) {
  console.log(`\nFAILED (${fails.length}${fails.length > 60 ? '+' : ''}):`)
  for (const f of fails) console.log('  ' + f)
  process.exit(1)
}
console.log('OK: every team, adding up all individual patches gives exactly the All numbers')
