import type { TeamFile } from '../../lib/data'

/** "VCT Americas" (the region is already in the name), "Game Changers NA · Americas". */
export function leagueText(t: TeamFile['team']): string {
  return t.region && !t.league.toLowerCase().includes(t.region.toLowerCase()) ? `${t.league} · ${t.region}` : t.league
}
