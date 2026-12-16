// Match scope for the Utility tab: which of the team's games on this map to count.
// "All matches" uses the pipeline's exact summaries; any other selection adds up the per-game cells in
// the utility file (counts only), so it works on the public site too. Spots for a selection are grouped
// by nearest callout and drawn at the callout's own (public valorant-api.com) position.

import type { MapRef, RoundType, Side, SideSummary, Spot, UtilityFile, UtilityGame } from '../../lib/data'
import type { RoundTypeFilter } from '../../lib/economy'

export type Scope = 'all' | 'last' | 'custom'

const BINS = 40
const pct = (part: number, whole: number) => (whole ? Math.round((1000 * part) / whole) / 10 : 0)

/** The games a scope covers (null = all, use the exact summaries). */
export function scopeKeys(data: UtilityFile, scope: Scope, picked: Set<string>): Set<string> | null {
  if (scope === 'all' || !data.games?.length) return null
  if (scope === 'last') return new Set([data.games[0].key])
  return new Set(data.games.filter((g) => picked.has(g.key)).map((g) => g.key))
}

/** Rounds on one side in the selected games, for one round type (or all). */
export function scopedRounds(games: UtilityGame[], keys: Set<string>, side: Side, rt: RoundTypeFilter): number {
  let n = 0
  for (const g of games) {
    if (!keys.has(g.key)) continue
    for (const [t, sides] of Object.entries(g.rounds)) if (rt === 'all' || t === rt) n += sides?.[side] ?? 0
  }
  return n
}

/** A SideSummary for one ability + side + round type, summed over the selected games. */
export function scopedSummary(
  data: UtilityFile,
  keys: Set<string>,
  ability: string,
  side: Side,
  rt: RoundTypeFilter,
  mapRef: MapRef | undefined,
): SideSummary | undefined {
  let casts = 0
  let buy = 0
  let setup = 0
  let withCast = 0
  const heat = new Map<number, number>()
  const zones = new Map<number, [number, number]>()
  for (const key of keys) {
    const cells = data.per_game?.[key]?.[ability]?.[side]
    if (!cells) continue
    for (const [t, cell] of Object.entries(cells) as [RoundType, NonNullable<(typeof cells)[RoundType]>][]) {
      if (rt !== 'all' && t !== rt) continue
      const [n, b, s, w, cellsHeat, cellZones] = cell
      casts += n
      buy += b
      setup += s
      withCast += w
      for (const [i, j, k] of cellsHeat) heat.set(i * BINS + j, (heat.get(i * BINS + j) ?? 0) + k)
      for (const [z, k, r] of cellZones) {
        const cur = zones.get(z) ?? [0, 0]
        zones.set(z, [cur[0] + k, cur[1] + r])
      }
    }
  }
  if (!casts) return undefined
  const rounds = scopedRounds(data.games ?? [], keys, side, rt)
  const regionCount = new Map<string, number>()
  for (const [z, [k]] of zones) {
    const region = data.zones?.[z]?.[1] ?? '?'
    regionCount.set(region, (regionCount.get(region) ?? 0) + k)
  }
  const spots: Spot[] = []
  for (const [z, [k, r]] of [...zones.entries()].sort((a, b) => b[1][0] - a[1][0])) {
    const [label, region] = data.zones?.[z] ?? ['?', '?']
    const c = mapRef?.callouts.find((x) => x.name === label)
    if (!c) continue
    spots.push({ label, toward: '', region, count: k, pct: pct(k, casts), rounds: r, x: c.x, y: c.y })
    if (spots.length === 8) break
  }
  return {
    casts,
    rounds,
    rounds_with_cast: withCast,
    per_round: rounds ? Math.round((100 * casts) / rounds) / 100 : 0,
    buy_phase_pct: pct(buy, casts),
    setup_pct: pct(setup, casts),
    regions: [...regionCount.entries()].sort((a, b) => b[1] - a[1]).map(([region, count]) => ({ region, count, pct: pct(count, casts) })),
    spots,
    heatmap: { bins: BINS, cells: [...heat.entries()].sort((a, b) => a[0] - b[0]).map(([ij, k]) => [Math.floor(ij / BINS), ij % BINS, k]) },
  }
}

/** Read scope=last / games=a,b from the URL (hash query). */
export function scopeFromUrl(): { scope: Scope; picked: Set<string> } {
  const q = new URLSearchParams(window.location.hash.split('?')[1] ?? '')
  const games = q.get('games')
  if (games) return { scope: 'custom', picked: new Set(games.split(',').filter(Boolean)) }
  return { scope: q.get('scope') === 'last' ? 'last' : 'all', picked: new Set() }
}

/** Write map / agent / scope into the URL without a navigation (so reload and links keep the view). */
export function scopeToUrl(map: string, agent: string, scope: Scope, picked: Set<string>) {
  const [path, query = ''] = window.location.hash.split('?')
  const q = new URLSearchParams(query)
  q.set('map', map)
  q.set('agent', agent)
  q.delete('scope')
  q.delete('games')
  if (scope === 'last') q.set('scope', 'last')
  if (scope === 'custom') q.set('games', [...picked].join(','))
  const next = `${path}?${q.toString().replace(/%2C/g, ',')}`
  if (next !== window.location.hash) history.replaceState(null, '', next)
}

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
