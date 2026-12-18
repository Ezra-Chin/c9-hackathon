import assert from 'node:assert/strict'
import type { MapPoolEntry, PlayerStats } from '../src/lib/data'
import type { Rate, SpikeMap } from '../src/lib/insights'
import { rankMaps } from '../src/features/team/mapRank'
import { operatorHolders, summarizeSpike, topPlayers, weightedRate } from '../src/features/scouting/reportModel'

const rate = (k: number, n: number): Rate => ({ k, n, pct: n ? (100 * k) / n : null, league_pct: 50, league_n: n, diff: 0, ci: [0, 100], conf: null })

const emptySpikeMap = (plants: number, plant: Rate, postPlant: Rate, retake: Rate, sites: SpikeMap['attack']['sites']): SpikeMap => ({
  attack: {
    rounds: 20,
    plants,
    plant_rate: plant,
    sites,
    post_plant: postPlant,
    time: { median: null, league_median: null, buckets: [] },
    zones: [],
    heatmap: { bins: 40, cells: [] },
  },
  defense: { rounds: 20, opp_plants: 0, opp_plant_rate: rate(0, 0), sites: [], retake, defuses: rate(0, 0) },
})

assert.deepEqual(weightedRate([rate(8, 10), rate(1, 10)]), { k: 9, n: 20, pct: 45 })
assert.deepEqual(weightedRate([]), { k: 0, n: 0, pct: null })

const spike = summarizeSpike({
  haven: emptySpikeMap(10, rate(5, 10), rate(4, 5), rate(2, 4), [{ site: 'A', ...rate(7, 10), won: rate(4, 7) }]),
  ascent: emptySpikeMap(20, rate(10, 20), rate(9, 10), rate(3, 6), [{ site: 'B', ...rate(15, 20), won: rate(9, 15) }]),
})
assert.deepEqual(spike.plant, { k: 15, n: 30, pct: 50 })
assert.deepEqual(spike.postPlant, { k: 13, n: 15, pct: (100 * 13) / 15 })
assert.deepEqual(spike.retake, { k: 5, n: 10, pct: 50 })
assert.deepEqual(spike.topSite, { site: 'B', count: 15, pct: 50 })
assert.equal(summarizeSpike({}).postPlant.pct, null)
assert.equal(summarizeSpike({}).topSite, null)

const player = (id: string, current: boolean, acs: number | null, maps: number): PlayerStats => ({
  id, name: id, current, acs, maps, rounds: maps * 20, agents: [], k: 0, d: 0, a: 0, kd: null, kpr: null,
  dpr: null, apr: null, adr: null, fk: 0, fd: 0, fk_fd: 0, op_kills: 0, op_rounds: 0, op_buy_pct: null, by_map: [],
})
const ordered = topPlayers([player('past-star', false, 400, 10), player('current-low', true, 100, 4), player('current-high', true, 250, 3)])
assert.deepEqual(ordered.map((p) => p.id), ['current-high', 'current-low', 'past-star'])
assert.deepEqual(topPlayers([player('a', true, 10, 1), player('b', true, 20, 2)], 1).map((p) => p.id), ['b'])
assert.deepEqual(operatorHolders([
  { ...player('one', true, 10, 2), op_rounds: 4 },
  { ...player('two', true, 10, 2), op_rounds: 9 },
]).map((p) => p.id), ['two', 'one'])

const map = (name: string, won: number, played: number): MapPoolEntry => ({
  map: name,
  played,
  won,
  lost: played - won,
  win_pct: (100 * won) / played,
  attack: { played: 0, won: 0, pct: null },
  defense: { played: 0, won: 0, pct: null },
  rounds_played: 0,
  comps: [],
  last_played: '',
})
const maps = rankMaps([map('below-cutoff', 0, 2), map('best', 5, 6), map('worst', 1, 6)])
assert.equal(maps.best?.map, 'best')
assert.equal(maps.worst?.map, 'worst')
assert.equal(rankMaps([map('single', 2, 3)]).worst, null)
assert.deepEqual(rankMaps([map('none', 0, 2)]), { best: null, worst: null, ranked: [] })

console.log('OK: weighted spike rates, empty samples, player and Operator ordering, and map selection')