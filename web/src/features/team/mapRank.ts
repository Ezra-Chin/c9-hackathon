// Best / weakest map: ONE rule on every page (Overview, habit cards, Scouting report): only maps played MIN_MAPS+
// times count (the tables tag the others "small sample"), the same minimum for best and weakest. Among those, maps
// rank by win % with PRIOR wins and losses added, so a longer record beats a short one at a similar rate (5-3 is a
// better "best" than 2-1); the record and win % on screen stay the real ones. Ties go to the map played more. Needs
// 2+ such maps with different real win %.

import type { MapPoolEntry } from '../../lib/data'

export const MIN_MAPS = 3 // a map needs this many games before it can be called best / weakest
const PRIOR = 2 // wins and losses added before ranking (a 50% start that a few games can't overturn alone)

/** Played too few times to be called best / weakest (the map tables mark these with <SampleWarn>). */
export const fewMaps = (m: MapPoolEntry) => m.played < MIN_MAPS

/** {best, worst, ranked}: ranked = maps played MIN_MAPS+ times, best first; best / worst are null with fewer than 2. */
export function rankMaps(pool: MapPoolEntry[]) {
  const score = (m: MapPoolEntry) => (m.won + PRIOR) / (m.played + 2 * PRIOR)
  const ranked = pool.filter((m) => !fewMaps(m)).sort((a, b) => score(b) - score(a) || b.played - a.played)
  const best = ranked[0]
  const worst = [...ranked].sort((a, b) => score(a) - score(b) || b.played - a.played)[0]
  const split = ranked.length > 1 && best.win_pct !== worst.win_pct
  return { best: split ? best : null, worst: split ? worst : null, ranked }
}

/** "Lost every map" / "Won every map" for a one-sided record (no best / weakest to pick then); null otherwise. */
export function sweepText(record: { won: number; lost: number }): string | null {
  if (record.won + record.lost === 0) return null
  return record.won === 0 ? 'Lost every map' : record.lost === 0 ? 'Won every map' : null
}
