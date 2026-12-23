// Patch filter views: rebuild a team's overview (TeamFile) and stats (StatsFile) for a set of patches by adding
// up the per-patch slices the pipeline writes (`by_patch`, counts only) and working out every % / rate here.
// With no filter (null) the original files are used unchanged, so "All patches" numbers are exactly the pipeline's.
// Pure functions (types only from data.ts), so a node script can check: all patches added up == All.

import type { RoundTypeFilter } from './economy'
import type {
  FcSlice,
  FirstContactSide,
  PlayerStats,
  RecentSeries,
  Side,
  StatsFile,
  StatsPatchSlice,
  TeamFile,
  TeamPatchSlice,
  WeaponBlock,
  WeaponCube,
  WeaponPlayer,
  Zone,
} from './data'
import { inSel, type PatchSel } from './patch'
import { pyPct, pyRound } from './round'

type Counts = Record<string, number>
const BINS = 40
const TOP_COMPS = 3
const TOP_ZONES = 8
const SIDES: Side[] = ['attacker', 'defender']

// same rounding as the pipeline (Python round), so summing every patch gives exactly the All numbers
const pct = pyPct
const per = (a: number, b: number, nd = 2) => (b ? pyRound(a / b, nd) : null)
const side = (played: number, won: number) => ({ played, won, pct: pct(won, played) })
const addCounts = (into: Counts, from: Counts | undefined) => {
  for (const [k, n] of Object.entries(from ?? {})) into[k] = (into[k] ?? 0) + n
  return into
}
/** most_common: count desc, ties keep first-seen order (like Python's Counter). */
const ranked = (c: Counts) => Object.entries(c).sort((a, b) => b[1] - a[1])
const sumCells = (lists: ([number, number, number][] | undefined)[]) => {
  const acc = new Map<number, number>()
  for (const l of lists) for (const [i, j, n] of l ?? []) acc.set(i * BINS + j, (acc.get(i * BINS + j) ?? 0) + n)
  return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([ij, n]) => [Math.floor(ij / BINS), ij % BINS, n] as [number, number, number])
}
const maxStr = (a: string, b: string) => (a > b ? a : b)

/** The patches of the selection that this file has a slice for. */
const slicesOf = <T,>(by: Record<string, T> | undefined, sel: Set<string>) => Object.entries(by ?? {}).filter(([p]) => sel.has(p)).map(([, s]) => s)

// ---------------------------------------------------------------- match history

/** Matches with at least one map on the picked patches; each keeps only those maps (series score recounted). */
export function filterHistory(history: RecentSeries[], sel: PatchSel): RecentSeries[] {
  if (!sel) return history
  const out: RecentSeries[] = []
  for (const s of history) {
    const maps = s.maps.filter((m) => inSel(sel, m.patch))
    if (!maps.length) continue
    if (maps.length === s.maps.length) out.push(s)
    else {
      const won = maps.filter((m) => m.won).length
      out.push({ ...s, maps, maps_won: won, maps_lost: maps.length - won })
    }
  }
  return out
}

// ---------------------------------------------------------------- team overview

export function teamView(team: TeamFile, sel: PatchSel): TeamFile {
  if (!sel || !team.by_patch) return team
  return combineTeam(team, slicesOf(team.by_patch, sel), filterHistory(team.history, sel))
}

export function combineTeam(team: TeamFile, slices: TeamPatchSlice[], history: RecentSeries[]): TeamFile {
  let maps = 0, won = 0, rounds = 0
  let first = '', last = ''
  const events: Counts = {}
  const sides = { attack: [0, 0], defense: [0, 0], pistols: [0, 0] }
  const pool = new Map<string, { n: number; w: number; r: number; atk: number[]; def: number[]; pis: number[]; last: string; comps: Map<string, [string[], number, number]> }>()
  const roster = new Map<string, { name: string; maps: number; last: string; agents: Counts }>()
  const agents: Counts = {}
  for (const s of [...slices].sort((a, b) => (a.first < b.first ? -1 : 1))) {
    maps += s.maps
    won += s.won
    rounds += s.rounds
    first = first && first < s.first ? first : s.first
    last = maxStr(last, s.last)
    addCounts(events, s.events)
    for (const k of ['attack', 'defense', 'pistols'] as const) {
      sides[k][0] += s.sides[k][0]
      sides[k][1] += s.sides[k][1]
    }
    for (const [mk, p] of Object.entries(s.pool)) {
      const e = pool.get(mk) ?? { n: 0, w: 0, r: 0, atk: [0, 0], def: [0, 0], pis: [0, 0], last: '', comps: new Map() }
      e.n += p.n
      e.w += p.w
      e.r += p.r
      for (const k of ['atk', 'def', 'pis'] as const) {
        e[k][0] += p[k][0]
        e[k][1] += p[k][1]
      }
      e.last = maxStr(e.last, p.last)
      for (const c of p.comps) {
        const ag = c.slice(0, -2) as string[]
        const key = ag.join('|')
        const cur = e.comps.get(key) ?? [ag, 0, 0]
        e.comps.set(key, [ag, cur[1] + (c[c.length - 2] as number), cur[2] + (c[c.length - 1] as number)])
      }
      pool.set(mk, e)
    }
    for (const [pid, r] of Object.entries(s.roster)) {
      const e = roster.get(pid) ?? { name: r.name, maps: 0, last: '', agents: {} }
      e.maps += r.maps
      if (r.last >= e.last) {
        e.last = r.last
        e.name = r.name
      }
      addCounts(e.agents, r.agents)
      roster.set(pid, e)
    }
    addCounts(agents, s.agents)
  }
  const current = new Set(team.roster.filter((p) => p.current).map((p) => p.id))
  const map_pool = [...pool.entries()]
    .map(([mk, e]) => ({
      map: mk,
      played: e.n,
      won: e.w,
      lost: e.n - e.w,
      win_pct: pct(e.w, e.n),
      attack: side(e.atk[0], e.atk[1]),
      defense: side(e.def[0], e.def[1]),
      pistols: side(e.pis[0], e.pis[1]),
      rounds_played: e.r,
      comps: [...e.comps.values()].sort((a, b) => b[1] - a[1]).slice(0, TOP_COMPS).map(([ag, count, w]) => ({ agents: ag, count, won: w })),
      last_played: e.last,
    }))
    .sort((a, b) => b.played - a.played || (b.win_pct ?? 0) - (a.win_pct ?? 0))
  return {
    ...team,
    sample: { maps, series: history.length, rounds, first, last, events: ranked(events).map(([e]) => e) },
    record: { won, lost: maps - won, win_pct: pct(won, maps) },
    rounds: { attack: side(sides.attack[0], sides.attack[1]), defense: side(sides.defense[0], sides.defense[1]), pistols: side(sides.pistols[0], sides.pistols[1]) },
    map_pool,
    agents: ranked(agents).map(([agent, picks]) => ({ agent, picks })),
    roster: [...roster.entries()]
      .map(([id, e]) => ({ id, name: e.name, maps: e.maps, current: current.has(id), last_seen: e.last, agents: ranked(e.agents).slice(0, 4).map(([agent, n]) => ({ agent, maps: n })) }))
      .sort((a, b) => Number(!a.current) - Number(!b.current) || b.maps - a.maps),
    recent: history.slice(0, 10),
    history,
  }
}

// ---------------------------------------------------------------- stats (players, first contact, every gun)

export function statsView(stats: StatsFile, sel: PatchSel): StatsFile {
  if (!sel || !stats.by_patch) return stats
  return combineStats(stats, slicesOf(stats.by_patch, sel))
}

/** First contact on one map for one round type ("all" = stats.maps[map] as it is), added up from the per-patch
 *  slices of the selected patches (null = every patch). Same shape as StatsFile.maps[map]. */
export function firstContactByType(stats: StatsFile, sel: PatchSel, rt: RoundTypeFilter, map: string): StatsFile['maps'][string] | undefined {
  if (rt === 'all' || !stats.by_patch) return stats.maps[map]
  const slices = sel ? slicesOf(stats.by_patch, sel) : Object.values(stats.by_patch)
  const out: StatsFile['maps'][string] = { maps: 0, rounds: 0 }
  const all: FcSlice[] = []
  for (const sd of SIDES) {
    const parts = slices.flatMap((s) => s.fcrt?.[rt]?.[map]?.[sd] ?? [])
    if (!parts.length) continue
    out[sd] = firstContact(parts)
    out.rounds += out[sd]!.rounds
    all.push(...parts)
  }
  if (!all.length) return undefined
  out.all = firstContact(all)
  return out
}

/** Rounds with a first contact on one map + side ('all' = both) for each round type: the filter buttons' counts. */
export function firstContactCounts(stats: StatsFile, sel: PatchSel, map: string, side: Side | 'all'): (rt: RoundTypeFilter) => number {
  const slices = !stats.by_patch ? [] : sel ? slicesOf(stats.by_patch, sel) : Object.values(stats.by_patch)
  const sides = side === 'all' ? SIDES : [side]
  return (rt) => {
    let n = 0
    for (const s of slices) {
      const m = rt === 'all' ? s.fc[map] : s.fcrt?.[rt]?.[map]
      for (const sd of sides) n += m?.[sd]?.contacts ?? 0
    }
    return n
  }
}

export function combineStats(stats: StatsFile, slices: StatsPatchSlice[]): StatsFile {
  const sample = { maps: 0, maps_with_events: 0, rounds: 0 }
  type P = StatsPatchSlice['players'][string]
  const P = new Map<string, P>()
  const fc = new Map<string, { maps: number; rounds: number; sides: Partial<Record<Side, FcSlice[]>> }>()
  // per gun: kills per player x agent, and the count cubes to add up
  const W = new Map<string, { agents: Record<string, Counts>; cubes: WeaponCube[] }>()
  for (const s of slices) {
    sample.maps += s.maps
    sample.maps_with_events += s.maps_with_events
    sample.rounds += s.rounds
    for (const [pid, p] of Object.entries(s.players)) {
      const e = P.get(pid)
      if (!e) {
        P.set(pid, { ...p, agents: { ...p.agents }, by_map: Object.fromEntries(Object.entries(p.by_map).map(([k, b]) => [k, { ...b, agents: { ...b.agents } }])) })
        continue
      }
      for (const k of ['maps', 'rounds', 'k', 'd', 'a', 'dmg', 'cs', 'fk', 'fd', 'op_kills', 'op_rounds'] as const) e[k] += p[k]
      e.name = p.name
      addCounts(e.agents, p.agents)
      for (const [mk, b] of Object.entries(p.by_map)) {
        const cur = e.by_map[mk]
        if (!cur) e.by_map[mk] = { ...b, agents: { ...b.agents } }
        else {
          for (const k of ['maps', 'rounds', 'k', 'd', 'a', 'dmg', 'fk', 'fd'] as const) cur[k] += b[k]
          addCounts(cur.agents, b.agents)
        }
      }
    }
    for (const [mk, f] of Object.entries(s.fc)) {
      const e = fc.get(mk) ?? { maps: 0, rounds: 0, sides: {} }
      e.maps += f.maps
      e.rounds += f.rounds
      for (const sd of SIDES) if (f[sd]) e.sides[sd] = [...(e.sides[sd] ?? []), f[sd]!]
      fc.set(mk, e)
    }
    for (const [g, ws] of Object.entries(s.w ?? {})) {
      const e = W.get(g) ?? { agents: {}, cubes: [] }
      for (const [pid, c] of Object.entries(ws.agents)) addCounts((e.agents[pid] ??= {}), c)
      e.cubes.push(ws.cube)
      W.set(g, e)
    }
  }

  const original = new Map(stats.players.map((p) => [p.id, p]))
  const players: PlayerStats[] = [...P.entries()]
    .map(([id, e]) => ({
      id,
      name: e.name,
      current: original.get(id)?.current ?? false,
      maps: e.maps,
      rounds: e.rounds,
      agents: ranked(e.agents).map(([agent, maps]) => ({ agent, maps })),
      k: e.k,
      d: e.d,
      a: e.a,
      kd: per(e.k, e.d),
      kpr: per(e.k, e.rounds),
      dpr: per(e.d, e.rounds),
      apr: per(e.a, e.rounds),
      adr: per(e.dmg, e.rounds, 1),
      acs: per(e.cs, e.rounds, 0),
      fk: e.fk,
      fd: e.fd,
      fk_fd: e.fk - e.fd,
      op_kills: e.op_kills,
      op_rounds: e.op_rounds,
      op_buy_pct: pct(e.op_rounds, e.rounds),
      by_map: Object.entries(e.by_map)
        .map(([map, b]) => ({
          map,
          ...b,
          agents: ranked(b.agents).map(([agent, maps]) => ({ agent, maps })),
          kpr: per(b.k, b.rounds),
          dpr: per(b.d, b.rounds),
          apr: per(b.a, b.rounds),
          adr: per(b.dmg, b.rounds, 1),
        }))
        .sort((a, b) => b.maps - a.maps),
    }))
    .sort((a, b) => Number(!a.current) - Number(!b.current) || b.maps - a.maps)

  const maps: StatsFile['maps'] = {}
  for (const [mk, e] of fc) {
    const out: StatsFile['maps'][string] = { maps: e.maps, rounds: e.rounds }
    const all: FcSlice[] = []
    for (const sd of SIDES) {
      const parts = e.sides[sd]
      if (!parts?.length) continue
      out[sd] = firstContact(parts)
      all.push(...parts)
    }
    if (all.length) out.all = firstContact(all)
    maps[mk] = out
  }

  return {
    ...stats,
    sample,
    players,
    maps,
    // every gun the file has (same order), rebuilt from its summed cubes; a gun with no slice data sums to zero
    weapons:
      stats.weapons &&
      Object.fromEntries(
        Object.entries(stats.weapons).map(([g, block]) => {
          const w = W.get(g)
          return [g, weaponFrom(block, mergeCubes(w?.cubes ?? []), w?.agents ?? {}, P)]
        }),
      ),
  }
}

function firstContact(parts: FcSlice[]): FirstContactSide {
  let rounds = 0, contacts = 0, fk = 0, fd = 0, wfk = 0, wfd = 0
  const times: Counts = {}
  // zone -> [first kills, sum x, sum y, first deaths, sum x, sum y] (centers weighted by count)
  const z = new Map<string, number[]>()
  for (const f of parts) {
    rounds += f.rounds
    contacts += f.contacts
    fk += f.fk
    fd += f.fd
    wfk += f.wfk
    wfd += f.wfd
    for (const [t, n] of f.t) times[t] = (times[t] ?? 0) + n // tenths of a second
    for (const [zone, nk, kx, ky, nd, dx, dy] of f.z) {
      const cur = z.get(zone) ?? [0, 0, 0, 0, 0, 0]
      z.set(zone, [cur[0] + nk, cur[1] + nk * kx, cur[2] + nk * ky, cur[3] + nd, cur[4] + nd * dx, cur[5] + nd * dy])
    }
  }
  const zoneList = (pick: (v: number[]) => [number, number, number, number], total: number): Zone[] =>
    [...z.entries()]
      .map(([zone, v]) => {
        const [count, won, sx, sy] = pick(v)
        return { zone, count, won, sx, sy }
      })
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, TOP_ZONES)
      .map(({ zone, count, won, sx, sy }) => {
        // same license rule as the pipeline: a center from fewer than 3 events sits on a coarse 5% grid
        const step = count < 3 ? 0.05 : 0.01
        const snap = (v: number) => pyRound(pyRound(v / count / step) * step, 4)
        return { zone, count, pct: pct(count, total), won, won_pct: pct(won, count), x: snap(sx), y: snap(sy) }
      })
  return {
    rounds,
    contacts,
    fk,
    fd,
    fk_pct: pct(fk, contacts),
    won_after_fk: wfk,
    won_after_fk_pct: pct(wfk, fk),
    won_after_fd: wfd,
    won_after_fd_pct: pct(wfd, fd),
    median_time: medianOf(times),
    fk_heatmap: { bins: BINS, cells: sumCells(parts.map((f) => f.fkh)) },
    fd_heatmap: { bins: BINS, cells: sumCells(parts.map((f) => f.fdh)) },
    zones: zoneList((v) => [v[0] + v[3], v[0], v[1] + v[4], v[2] + v[5]], contacts),
    fk_zones: zoneList((v) => [v[0], v[0], v[1], v[2]], fk),
    fd_zones: zoneList((v) => [v[3], v[3], v[4], v[5]], fd),
  }
}

/** Exact median (like Python's statistics.median) from a histogram of times in tenths of a second. */
function medianOf(h: Counts): number | null {
  const bins = Object.entries(h).map(([t, n]) => [Number(t), n]).sort((a, b) => a[0] - b[0])
  const total = bins.reduce((n, [, k]) => n + k, 0)
  if (!total) return null
  const at = (i: number) => {
    // the i-th smallest time (0-based)
    let seen = 0
    for (const [t, n] of bins) {
      if (i < seen + n) return t / 10
      seen += n
    }
    return bins[bins.length - 1][0] / 10
  }
  const mid = Math.floor(total / 2)
  return pyRound(total % 2 ? at(mid) : (at(mid - 1) + at(mid)) / 2, 1)
}

/** Add count cubes: rows with the same key are summed. */
export function mergeCubes(cubes: WeaponCube[]): WeaponCube {
  const add = <R extends (string | number)[]>(lists: R[][], nKeys: number): R[] => {
    const acc = new Map<string, R>()
    for (const l of lists)
      for (const r of l) {
        const key = JSON.stringify(r.slice(0, nKeys))
        const cur = acc.get(key)
        if (!cur) acc.set(key, [...r] as R)
        else for (let i = nKeys; i < r.length; i++) (cur[i] as number) += r[i] as number
      }
    return [...acc.values()]
  }
  const heat: WeaponCube['heat'] = {}
  for (const mk of new Set(cubes.flatMap((c) => Object.keys(c.heat)))) heat[mk] = add(cubes.map((c) => c.heat[mk] ?? []), 6)
  return {
    kills: add(cubes.map((c) => c.kills), 5),
    spots: add(cubes.map((c) => c.spots), 5),
    heat,
    held: add(cubes.map((c) => c.held), 3),
    agg: add(cubes.map((c) => c.agg ?? []), 7),
  }
}

/** One gun's block (same shape as the pipeline's weapon_block) from its summed cube. `block` = the gun's All block
 *  (only its timing labels are used). A player's held rounds = the sum of their cube.held rows. */
function weaponFrom(block: WeaponBlock, cube: WeaponCube, gunAgents: Record<string, Counts>, P: Map<string, { name: string; rounds: number }>): WeaponBlock {
  const labels = block.timing.map((t) => t.label)
  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0)
  const team = cube.held.filter((r) => r[1] === '')
  const rounds: Partial<Record<Side, number>> = {}
  const heldRounds = { attacker: 0, defender: 0 }
  for (const [, , sd, n, o] of team) {
    rounds[sd] = (rounds[sd] ?? 0) + n
    heldRounds[sd] += o
  }
  const heldOf: Counts = {}
  for (const [, pid, , , o] of cube.held) if (pid) heldOf[pid] = (heldOf[pid] ?? 0) + o
  const kills = sum(cube.kills, (r) => r[5])
  const byPlayer: Counts = {}
  for (const r of cube.kills) byPlayer[r[1]] = (byPlayer[r[1]] ?? 0) + r[5]
  const players: WeaponPlayer[] = ranked(byPlayer).map(([id, n]) => {
    const pr = cube.kills.filter((r) => r[1] === id)
    const p = P.get(id)
    const held = heldOf[id] ?? 0
    return {
      id,
      name: p?.name ?? '?',
      kills: n,
      agents: gunAgents[id] ?? {},
      first_bloods: sum(pr, (r) => (r[3] ? r[5] : 0)),
      by_side: { attacker: sum(pr, (r) => (r[2] === 'attacker' ? r[5] : 0)), defender: sum(pr, (r) => (r[2] === 'defender' ? r[5] : 0)) },
      held_rounds: held,
      rounds: p?.rounds ?? 0,
      held_pct: pct(held, p?.rounds ?? 0),
    }
  })
  // players who held the gun a lot but never got a kill with it (same rule as the pipeline)
  for (const [id, p] of P) {
    const held = heldOf[id] ?? 0
    if (held >= 5 && !byPlayer[id])
      players.push({ id, name: p.name, kills: 0, agents: {}, first_bloods: 0, by_side: { attacker: 0, defender: 0 }, held_rounds: held, rounds: p.rounds, held_pct: pct(held, p.rounds) })
  }
  const mapKeys = new Set([...cube.kills.map((r) => r[0]), ...team.filter((r) => r[4] > 0).map((r) => r[0])])
  const maps: WeaponBlock['maps'] = {}
  for (const mk of [...mapKeys].sort()) {
    const mr = cube.kills.filter((r) => r[0] === mk)
    const held = team.filter((r) => r[0] === mk)
    const r = sum(held, (x) => x[3])
    const o = sum(held, (x) => x[4])
    const bySide: Partial<Record<Side, number>> = {}
    for (const x of mr) bySide[x[2]] = (bySide[x[2]] ?? 0) + x[5]
    maps[mk] = {
      kills: sum(mr, (x) => x[5]),
      rounds: r,
      held_rounds: o,
      held_pct: pct(o, r),
      by_side: bySide,
      heatmap: { bins: BINS, cells: sumCells([(cube.heat[mk] ?? []).filter((x) => x[3] === 0).map((x) => [x[4], x[5], x[6]] as [number, number, number])]) },
      spots: [], // the Weapons tab builds its spots from cube.spots
    }
  }
  return {
    kills,
    first_bloods: sum(cube.kills, (r) => (r[3] ? r[5] : 0)),
    rounds,
    held_rounds: heldRounds,
    held_pct: { attacker: pct(heldRounds.attacker, rounds.attacker ?? 0), defender: pct(heldRounds.defender, rounds.defender ?? 0) },
    by_side: { attacker: sum(cube.kills, (r) => (r[2] === 'attacker' ? r[5] : 0)), defender: sum(cube.kills, (r) => (r[2] === 'defender' ? r[5] : 0)) },
    timing: labels.map((label, i) => ({ label, kills: sum(cube.kills, (r) => (r[4] === i ? r[5] : 0)) })),
    players,
    maps,
    cube,
    league: block.league, // league profile is all patches (the aggression definition stays fixed)
  }
}
