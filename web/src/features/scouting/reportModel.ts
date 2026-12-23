import type { PlayerStats } from '../../lib/data'
import type { Rate, SpikeFile } from '../../lib/insights'
import { topAgent } from '../team/topAgent'

export interface ReportRate {
  k: number
  n: number
  pct: number | null
}

export function weightedRate(rates: readonly Pick<Rate, 'k' | 'n'>[]): ReportRate {
  const k = rates.reduce((sum, rate) => sum + rate.k, 0)
  const n = rates.reduce((sum, rate) => sum + rate.n, 0)
  return { k, n, pct: n ? (100 * k) / n : null }
}

export function summarizeSpike(maps: SpikeFile['maps']) {
  const played = Object.values(maps)
  const plantCounts = new Map<string, number>()
  let totalPlants = 0
  for (const map of played) {
    totalPlants += map.attack.plants
    for (const site of map.attack.sites) plantCounts.set(site.site, (plantCounts.get(site.site) ?? 0) + site.k)
  }
  const [site, count] = [...plantCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  return {
    plant: weightedRate(played.map((map) => map.attack.plant_rate)),
    postPlant: weightedRate(played.map((map) => map.attack.post_plant)),
    retake: weightedRate(played.map((map) => map.defense.retake)),
    topSite: site && totalPlants ? { site, count, pct: (100 * count) / totalPlants } : null,
  }
}

/** Maps a player needs to be ranked by ACS: a third of the team's maps, at least 3 (a 2-map stand-in can't lead). */
export const rankedMaps = (teamMaps: number) => Math.max(3, Math.ceil(teamMaps / 3))

/** Current roster first; within it, players with enough maps (rankedMaps) by ACS, the others after them. */
export function topPlayers<T extends Pick<PlayerStats, 'current' | 'acs' | 'maps' | 'id' | 'name'>>(players: readonly T[], teamMaps: number, limit = 5): T[] {
  const enough = (p: T) => Number(p.maps >= rankedMaps(teamMaps))
  return [...players]
    .sort((a, b) => Number(b.current) - Number(a.current) || enough(b) - enough(a) || (b.acs ?? -1) - (a.acs ?? -1) || b.maps - a.maps || a.name.localeCompare(b.name))
    .slice(0, limit)
}

export type OperatorHolder = { id: string; name: string; agent?: string; heldRounds: number; rounds: number; pct: number | null; kills: number }

/** Op holders, most Op rounds first; each named by their most-played agent (the naming rule), not the Op agent. */
export function operatorHolders(stats: PlayerStats[], max = 2): OperatorHolder[] {
  return [...stats]
    .filter((player) => player.op_rounds > 0)
    .sort((a, b) => b.op_rounds - a.op_rounds || (b.op_buy_pct ?? -1) - (a.op_buy_pct ?? -1) || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((player) => ({
      id: player.id,
      name: player.name,
      agent: topAgent(player.agents),
      heldRounds: player.op_rounds,
      rounds: player.rounds,
      pct: player.op_buy_pct,
      kills: player.op_kills,
    }))
}
