// Best / weakest map: ONE rule on every page (Overview, habit cards, Scouting report), one a coach can check against
// the map table: only maps played MIN_MAPS+ times count (the tables tag the others "small sample"); among those,
// best = highest map win %, weakest = lowest; ties go to the map played more. Needs 2+ such maps with different rates.

import type { MapPoolEntry } from '../../lib/data'

export const MIN_MAPS = 3 // a map needs this many games before it can be called best / weakest

/** Played too few times to be called best / weakest (the map tables mark these with <SampleWarn>). */
export const fewMaps = (m: MapPoolEntry) => m.played < MIN_MAPS

/** {best, worst, ranked}: ranked = maps played MIN_MAPS+ times, best first; best / worst are null with fewer than 2. */
export function rankMaps(pool: MapPoolEntry[]) {
  const rate = (m: MapPoolEntry) => m.win_pct ?? 0
  const ranked = pool.filter((m) => !fewMaps(m)).sort((a, b) => rate(b) - rate(a) || b.played - a.played)
  const best = ranked[0]
  const worst = [...ranked].sort((a, b) => rate(a) - rate(b) || b.played - a.played)[0]
  const split = ranked.length > 1 && rate(best) !== rate(worst)
  return { best: split ? best : null, worst: split ? worst : null, ranked }
}

/** "Lost every map" / "Won every map" for a one-sided record (no best / weakest to pick then); null otherwise. */
export function sweepText(record: { won: number; lost: number }): string | null {
  if (record.won + record.lost === 0) return null
  return record.won === 0 ? 'Lost every map' : record.lost === 0 ? 'Won every map' : null
}
