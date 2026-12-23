import type { PlayerStats, WeaponBlock } from '../../lib/data'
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

export function topPlayers<T extends Pick<PlayerStats, 'current' | 'acs' | 'maps' | 'id' | 'name'>>(players: readonly T[], limit = 5): T[] {
  return [...players]
    .sort((a, b) => Number(b.current) - Number(a.current) || (b.acs ?? -1) - (a.acs ?? -1) || b.maps - a.maps || a.name.localeCompare(b.name))
    .slice(0, limit)
}

export type OperatorHolder = { id: string; name: string; agent?: string; heldRounds: number; rounds: number; pct: number | null; kills: number }

/** The agent a player got their Op kills on (most kills); their most-played agent when they have no Op kills. */
function opAgent(player: PlayerStats, operator: WeaponBlock | undefined): string | undefined {
  const kills = Object.entries(operator?.players.find((p) => p.id === player.id)?.agents ?? {}).filter(([, n]) => n > 0)
  return kills.sort((a, b) => b[1] - a[1])[0]?.[0] ?? topAgent(player.agents)
}

export function operatorHolders(stats: PlayerStats[], operator?: WeaponBlock, max = 2): OperatorHolder[] {
  return [...stats]
    .filter((player) => player.op_rounds > 0)
    .sort((a, b) => b.op_rounds - a.op_rounds || (b.op_buy_pct ?? -1) - (a.op_buy_pct ?? -1) || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((player) => ({
      id: player.id,
      name: player.name,
      agent: opAgent(player, operator),
      heldRounds: player.op_rounds,
      rounds: player.rounds,
      pct: player.op_buy_pct,
      kills: player.op_kills,
    }))
}
