// Best / weakest map without being fooled by tiny samples: maps are ranked by the 95% Wilson interval of their
// map win rate (best = highest lower bound, weakest = lowest upper bound), so 10-4 beats 3-1 and 2-1 rarely leads.

import type { MapPoolEntry } from '../../lib/data'

export const MIN_MAPS = 3 // a map needs this many games before it can be called best / weakest

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 1]
  const p = k / n
  const den = 1 + (z * z) / n
  const mid = (p + (z * z) / (2 * n)) / den
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den
  return [Math.max(0, mid - half), Math.min(1, mid + half)]
}

/** {best, worst, ranked} among maps played MIN_MAPS+ times (worst is null with fewer than 2 such maps). */
export function rankMaps(pool: MapPoolEntry[]) {
  const ok = pool.filter((m) => m.played >= MIN_MAPS)
  const lo = (m: MapPoolEntry) => wilson(m.won, m.played)[0]
  const hi = (m: MapPoolEntry) => wilson(m.won, m.played)[1]
  const ranked = [...ok].sort((a, b) => lo(b) - lo(a) || b.played - a.played)
  const best = ranked[0] ?? null
  const worst = ok.length > 1 ? [...ok].filter((m) => m !== best).sort((a, b) => hi(a) - hi(b) || b.played - a.played)[0] : null
  return { best, worst, ranked }
}
