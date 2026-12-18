// Types + loading for the Insights endpoints (pipeline/insights_api.py): findings vs the league baseline (Scouting report) and
// the spike (plant / post-plant / retake) numbers. Both follow the team's patch filter (?patches=).

import { getJson, type Side } from './data'
import type { PatchSel } from './patch'
import type { RoundType } from './data'
import type { RoundTypeFilter } from './economy'

export type Confidence = 'high' | 'medium' | 'low'

/** k of n for the team next to the league's rate (same map / side / patches), with a 95% Wilson interval. */
export interface Rate {
  k: number
  n: number
  pct: number | null
  league_pct: number
  league_n: number
  diff: number
  ci: [number, number]
  conf: Confidence | null
}

export interface Finding {
  kind: 'gun_side' | 'gun_hold' | 'util_setup' | 'plant_site' | 'post_plant' | 'retake' | 'first_contact' | 'map_side' | 'pistol'
  key: string
  head: string
  evidence: string
  link: { tab: 'overview' | 'matches' | 'maps' | 'utility' | 'weapons'; path?: string[]; query?: Record<string, string> }
  stat: Rate
  p: number
  strength: number
  hero?: boolean
  map?: string
  agent?: string
  player?: string | null
  gun?: string
}

export interface InsightsFile {
  team: string
  findings: Finding[]
  candidates: number
  /** valid maps this team played on the selected patches */
  maps: number
  baseline: {
    sides: Record<Side, number | null>
    /** pistol round win % and first-kill % per side, every team */
    pistol: Record<Side, number | null>
    fk: Record<Side, number | null>
    maps: Record<string, Record<Side, { win_pct: number | null; fk_pct: number | null }>>
  }
  rules: { min_diff_pts: number; min_n: Record<string, number>; confidence: { label: Confidence; max_p: number; min_n: number }[] }
}

export interface SpikeSite extends Rate {
  site: string
  /** attack: rounds won after planting on this site; defense: retakes won when the opponent planted here */
  won: Rate
}

export interface SpikeMap {
  attack: {
    rounds: number
    plants: number
    plant_rate: Rate
    sites: SpikeSite[]
    post_plant: Rate
    time: { median: number | null; league_median: number | null; buckets: { label: string; n: number; league: number }[] }
    zones: { zone: string; count: number; pct: number; won: number; x: number; y: number }[]
    heatmap: { bins: number; cells: [number, number, number][] }
  }
  defense: {
    rounds: number
    opp_plants: number
    opp_plant_rate: Rate
    sites: SpikeSite[]
    retake: Rate
    defuses: Rate
  }
}

export interface SpikeFile {
  team: string
  round_type: RoundType | 'bonus' | null
  maps: Record<string, SpikeMap>
  /** this team's rounds per map and filter (attack + defense), whatever round type was asked for */
  round_counts: Record<string, Record<RoundTypeFilter, number>>
  settings: { heatmap_bins: number; plant_timing: string[]; round_types: RoundType[] }
}

const enc = encodeURIComponent

/** The API's ?patches= value for a selection (null = every patch). */
export const patchesQuery = (sel: PatchSel) => (sel === null ? '' : sel.size ? [...sel].sort().join(',') : 'none')

export const loadInsights = (teamId: string, sel: PatchSel) => {
  const p = patchesQuery(sel)
  return getJson<InsightsFile>(`insights/${enc(teamId)}${p ? `?patches=${enc(p)}` : ''}`)
}

export const loadSpike = (teamId: string, sel: PatchSel, rt: RoundTypeFilter) => {
  const q = new URLSearchParams()
  const p = patchesQuery(sel)
  if (p) q.set('patches', p)
  if (rt !== 'all') q.set('rt', rt)
  const qs = q.toString()
  return getJson<SpikeFile>(`spike/${enc(teamId)}${qs ? `?${qs}` : ''}`)
}

export const CONF_LABEL: Record<Confidence, string> = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }
