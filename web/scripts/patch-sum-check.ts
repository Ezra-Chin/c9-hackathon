// Sum check for the patch filter: for every team, adding up EVERY patch's slice (with the same code the
// website uses, src/lib/patchViews.ts + the Utility tab's per-game sums) must give the "All patches" numbers the
// pipeline wrote. Run from web/:  npm run check:patches   (reads ../public-data; no GRID data needed)
//
// Known, intended differences (not counted as failures):
//   - first-contact zone centres: recomputed as a count-weighted mean of rounded per-patch centres;
//     checked to within 0.06 (zones are drawn as numbered markers, never as exact positions).
//   - top-3 comps / top-8 zones: ties may come out in a different order, so they're compared as counts.

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { combineStats, combineTeam, filterHistory } from '../src/lib/patchViews'
import { scopedRounds, scopedSummary } from '../src/features/utility/utilityScope'
import type { StatsFile, TeamFile, UtilityEntry, UtilityFile, Side } from '../src/lib/data'

const ROOT = process.env.PUBLIC_DATA ?? join(process.cwd(), '..', 'public-data') // run from web/
const read = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T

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

const teamIds = readdirSync(join(ROOT, 'teams')).filter((f) => /^\d+\.json$/.test(f)).map((f) => f.replace('.json', ''))
const known: Record<string, string> = {}
let utilFiles = 0

for (const id of teamIds) {
  // ---------------- overview
  const team = read<TeamFile>(join(ROOT, 'teams', `${id}.json`))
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

  // ---------------- stats: players, first contact, Operator
  const sp = join(ROOT, 'stats', `${id}.json`)
  if (existsSync(sp)) {
    const stats = read<StatsFile>(sp)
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
      const o = stats.operator
      const so = sum.operator
      same(`${id} operator`, {
        kills: so.kills, first_bloods: so.first_bloods, rounds: so.rounds, op_rounds: so.op_rounds, by_side: so.by_side, timing: so.timing,
        players: Object.fromEntries(so.players.map((p) => [p.id, { ...p }])),
        maps: Object.fromEntries(Object.entries(so.maps).map(([k, m]) => [k, { kills: m.kills, rounds: m.rounds, op_rounds: m.op_rounds, op_buy_pct: m.op_buy_pct, by_side: m.by_side, heatmap: m.heatmap }])),
      }, {
        kills: o.kills, first_bloods: o.first_bloods, rounds: o.rounds, op_rounds: o.op_rounds, by_side: o.by_side, timing: o.timing,
        players: Object.fromEntries(o.players.map((p) => [p.id, { ...p }])),
        maps: Object.fromEntries(Object.entries(o.maps).map(([k, m]) => [k, { kills: m.kills, rounds: m.rounds, op_rounds: m.op_rounds, op_buy_pct: m.op_buy_pct, by_side: m.by_side, heatmap: m.heatmap }])),
      })
      // the count cubes themselves (row order free)
      if (o.cube) {
        const norm = (rows: (string | number)[][]) => Object.fromEntries(rows.map((r) => [JSON.stringify(r.slice(0, -1)), r[r.length - 1]]))
        const normHeld = (rows: (string | number)[][]) => Object.fromEntries(rows.map((r) => [JSON.stringify(r.slice(0, 3)), r.slice(3)]))
        same(`${id} op cube`, { k: norm(so.cube!.kills), s: norm(so.cube!.spots), h: normHeld(so.cube!.held) }, { k: norm(o.cube.kills), s: norm(o.cube.spots), h: normHeld(o.cube.held) })
        for (const mk of Object.keys(o.cube.heat)) same(`${id} op heat ${mk}`, norm(so.cube!.heat[mk] ?? []), norm(o.cube.heat[mk]))
      }
      if (id === '79' || id === '3429') {
        known[`${id} Op kills`] = `${o.kills} (summed ${so.kills})`
        const oxy = o.players.find((p) => p.name === 'OXY')
        if (oxy) known[`${id} OXY Op kills`] = `${oxy.kills} (summed ${so.players.find((p) => p.id === oxy.id)?.kills})`
      }
    }
  }

  // ---------------- utility: every game has a patch; per-patch map counts add up; summing every game's cells == All
  const ud = join(ROOT, 'utility', id)
  if (existsSync(join(ud, 'index.json'))) {
    const ix = read<{ entries: UtilityEntry[] }>(join(ud, 'index.json'))
    for (const e of ix.entries) {
      const where = `${id} utility ${e.file}`
      same(where, Object.values(e.patches ?? {}).reduce((n, k) => n + k, 0), e.maps)
      const u = read<UtilityFile>(join(ud, e.file))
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

console.log(`${teamIds.length} teams, ${utilFiles} utility files, ${checked.toLocaleString()} values compared`)
for (const [k, v] of Object.entries(known)) console.log(`  ${k}: ${v}`)
if (fails.length) {
  console.log(`\nFAILED (${fails.length}${fails.length > 60 ? '+' : ''}):`)
  for (const f of fails) console.log('  ' + f)
  process.exit(1)
}
console.log('OK: every team, adding up all individual patches gives exactly the All numbers')
