// Which maps a board can be on.

import { MAPS, type TeamFile } from '../../lib/data'

/** Maps with a minimap + callouts: the team's map pool first (most played), then the rest A-Z. */
export function boardMaps(team: TeamFile | null): string[] {
  const pool = team?.map_pool.map((m) => m.map).filter((m) => MAPS[m]) ?? []
  const rest = Object.keys(MAPS)
    .filter((m) => !pool.includes(m) && MAPS[m].callouts.length > 0)
    .sort()
  return [...pool, ...rest]
}
