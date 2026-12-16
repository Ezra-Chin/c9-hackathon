// Types + loading for the files written by the Python pipeline (see README).
//
// Small files (team list, map + agent reference) are bundled into the site.
// Per-team files (overview, utility index, utility) are emitted as separate static JSON assets and fetched
// only when a coach opens that team, so the site stays fast with 160 teams.

import type { PatchInfo } from './patch'

export type Side = 'defender' | 'attacker'

// ---------------------------------------------------------------- teams (pipeline/build_teams.py)

export interface TeamSummary {
  id: string
  name: string
  other_names: string[]
  league: string
  region: string
  maps: number
  series: number
  first: string
  last: string
  record: { won: number; lost: number; win_pct: number | null }
}

export interface SideStat {
  played: number
  won: number
  pct: number | null
}

export interface MapPoolEntry {
  map: string
  played: number
  won: number
  lost: number
  win_pct: number | null
  attack: SideStat
  defense: SideStat
  pistols?: SideStat
  rounds_played: number
  comps: { agents: string[]; count: number; won: number }[]
  last_played: string
}

export interface RecentSeries {
  series_id: string
  date: string
  event: string
  stage?: string
  opponent: { id: string; name: string }
  maps_won: number
  maps_lost: number
  /** newest patch among this match's maps ("12.07") */
  patch?: string | null
  maps: { map: string; game?: number; score: number; opp_score: number; won: boolean; first_side?: Side; patch?: string | null }[]
}

export interface TeamFile {
  team: { id: string; name: string; other_names: string[]; league: string; region: string }
  sample: { maps: number; series: number; rounds: number; first: string; last: string; events: string[] }
  record: { won: number; lost: number; win_pct: number | null }
  rounds: { attack: SideStat; defense: SideStat; pistols: SideStat }
  map_pool: MapPoolEntry[]
  agents: { agent: string; picks: number }[]
  roster: {
    id: string
    name: string
    maps: number
    current: boolean
    last_seen: string
    agents: { agent: string; maps: number }[]
  }[]
  recent: RecentSeries[]
  history: RecentSeries[]
  note: string
  /** patches this team played (oldest first) and summable per-patch counts (pipeline/build_teams.py patch_slice) */
  patches?: PatchInfo[]
  by_patch?: Record<string, TeamPatchSlice>
}

/** [played, won] */
export type PW = [number, number]
export interface TeamPatchSlice {
  maps: number
  won: number
  rounds: number
  first: string
  last: string
  events: Record<string, number>
  sides: { attack: PW; defense: PW; pistols: PW }
  /** comps: [...5 agents, maps, won] */
  pool: Record<string, { n: number; w: number; r: number; atk: PW; def: PW; pis: PW; last: string; comps: (string | number)[][] }>
  roster: Record<string, { name: string; maps: number; last: string; agents: Record<string, number> }>
  agents: Record<string, number>
}

// ---------------------------------------------------------------- stats (pipeline/build_stats.py)

export type HeatmapBins = { bins: number; cells: [number, number, number][] }

export interface Zone {
  zone: string
  count: number
  pct: number | null
  won: number
  won_pct: number | null
  x: number
  y: number
}

export interface FirstContactSide {
  rounds: number
  contacts: number
  fk: number
  fd: number
  fk_pct: number | null
  won_after_fk: number
  won_after_fk_pct: number | null
  won_after_fd: number
  won_after_fd_pct: number | null
  median_time: number | null
  fk_heatmap: HeatmapBins
  fd_heatmap: HeatmapBins
  zones: Zone[]
  fk_zones?: Zone[]
  fd_zones?: Zone[]
}

export interface PlayerMapStats {
  map: string
  maps: number
  rounds: number
  k: number
  d: number
  a: number
  dmg: number
  fk: number
  fd: number
  agents: { agent: string; maps: number }[]
  kpr: number | null
  dpr: number | null
  apr: number | null
  adr: number | null
}

export interface PlayerStats {
  id: string
  name: string
  current: boolean
  maps: number
  rounds: number
  agents: { agent: string; maps: number }[]
  k: number
  d: number
  a: number
  kd: number | null
  kpr: number | null
  dpr: number | null
  apr: number | null
  adr: number | null
  acs: number | null
  fk: number
  fd: number
  fk_fd: number
  op_kills: number
  op_rounds: number
  op_buy_pct: number | null
  by_map: PlayerMapStats[]
}

/** One player's line in a gun block (stats.weapons[gun].players). */
export interface WeaponPlayer {
  id: string
  name: string
  kills: number
  agents: Record<string, number>
  first_bloods: number
  by_side: Record<Side, number>
  held_rounds: number
  rounds: number
  held_pct: number | null
}

/** One gun on the Weapons tab (operator, odin, ...). Every gun in pipeline/build_stats.py WEAPONS has this shape. */
export interface WeaponBlock {
  kills: number
  first_bloods: number
  rounds: Partial<Record<Side, number>>
  held_rounds: Record<Side, number>
  held_pct: Record<Side, number | null>
  by_side: Record<Side, number>
  timing: { label: string; kills: number }[]
  players: WeaponPlayer[]
  maps: Record<
    string,
    { kills: number; rounds: number; held_rounds: number; held_pct: number | null; by_side: Partial<Record<Side, number>>; heatmap: HeatmapBins; spots: Zone[] }
  >
  /** Count cubes behind the page's filters (player / side / first kills only). */
  cube: WeaponCube
}

export interface StatsFile {
  team: { id: string }
  sample: { maps: number; maps_with_events: number; rounds: number }
  players: PlayerStats[]
  maps: Record<string, { maps: number; rounds: number; all?: FirstContactSide } & Partial<Record<Side, FirstContactSide>>>
  /** gun id (GRID's weapon name: operator, odin, ...) -> its block, in the pipeline's WEAPONS order; missing in old files */
  weapons?: Record<string, WeaponBlock>
  notes: Record<string, string>
  settings?: { heatmap_bins: number; op_timing: string[] }
  /** summable per-patch counts (pipeline/build_stats.py patch_slice) */
  by_patch?: Record<string, StatsPatchSlice>
}

type Counts = Record<string, number>
export interface StatsPatchSlice {
  maps: number
  maps_with_events: number
  rounds: number
  players: Record<
    string,
    {
      name: string
      maps: number
      rounds: number
      k: number
      d: number
      a: number
      dmg: number
      cs: number
      fk: number
      fd: number
      op_kills: number
      op_rounds: number
      agents: Counts
      by_map: Record<string, { maps: number; rounds: number; k: number; d: number; a: number; dmg: number; fk: number; fd: number; agents: Counts }>
    }
  >
  fc: Record<string, { maps: number; rounds: number } & Partial<Record<Side, FcSlice>>>
  /** per gun (same keys as StatsFile.weapons): its count cube + {player: {agent: kills}} */
  w: Record<string, { cube: WeaponCube; agents: Record<string, Counts> }>
}
export interface FcSlice {
  rounds: number
  contacts: number
  fk: number
  fd: number
  wfk: number
  wfd: number
  /** [time in tenths of a second, first contacts] (first-kill time histogram, exact median) */
  t: [number, number][]
  fkh: [number, number, number][]
  fdh: [number, number, number][]
  /** [zone, first kills, x, y, first deaths, x, y] */
  z: [string, number, number, number, number, number, number][]
}

/** 0/1 flag: was this kill the first kill of the round. */
type Fb = 0 | 1
export interface WeaponCube {
  /** [map, player, side, first kill, timing bucket index (WeaponBlock.timing), kills] */
  kills: [string, string, Side, Fb, number, number][]
  /** [map, player, side, first kill, callout where the shooter stood, kills] */
  spots: [string, string, Side, Fb, string, number][]
  /** map -> [player, side, first kill, 0 = shooter spot | 1 = victim spot, col, row, kills] on settings.heatmap_bins */
  heat: Record<string, [string, Side, Fb, 0 | 1, number, number, number][]>
  /** [map, player ('' = whole team), side, rounds played, rounds the gun was held after the buy phase] */
  held: [string, string, Side, number, number][]
}

/** One kill with a given gun, both positions; only exists locally (web/local-data/weapons/{gun}, git-ignored). */
export interface LocalWeaponKill {
  map: string
  p: string
  name: string
  agent: string | null
  v: string
  vname: string
  vagent: string | null
  side: Side
  fb: boolean
  round: number
  t: number // seconds after the buy phase ended
  kxy: [number, number] | null // where the shooter stood (0-1 on the minimap)
  vxy: [number, number] | null // where the victim was
  kat: string
  vat: string
  series: string
  game: number | null
  date: string
  patch?: string | null
  opp: string
}

// ---------------------------------------------------------------- utility (pipeline/build_utility.py)

/** How much a team spent in a round (pipeline/economy.py). */
export type RoundType = 'pistol' | 'eco' | 'force' | 'full'

export interface Spot {
  label: string // nearest callout, e.g. "C Site"
  toward: string // second-nearest callout, tells same-named spots apart
  region?: string // not on the per-round-type summaries
  count: number
  pct: number
  rounds: number
  x: number // 0-1 across the minimap image
  y: number // 0-1 down the minimap image
  metres_from_callout?: number
}

export interface SideSummary {
  casts: number
  rounds: number
  rounds_with_cast: number
  per_round: number
  buy_phase_pct: number
  setup_pct: number
  regions: { region: string; count: number; pct: number }[]
  spots: Spot[]
  heatmap: { bins: number; cells: [number, number, number][] } // [col, row, count]
  read?: string // only on the "all rounds" summaries
}

export interface UtilityFile {
  team: { id: string; name: string }
  map: { name: string }
  agent: string
  players: { name: string; casts: number }[]
  sample: {
    maps: number
    series: number
    events: string[]
    first: string
    last: string
    rounds: Partial<Record<Side, number>>
    /** rounds per round type of this team (types add up to `rounds`) */
    rounds_by_type?: Partial<Record<RoundType, Partial<Record<Side, number>>>>
    casts_by_type?: Partial<Record<RoundType, number>>
    casts_used: number
  }
  settings: {
    setup_window_s: number
    cluster_radius_m: number
    round_types?: { pistol_rounds: number[]; eco_max: number; full_min: number }
  }
  abilities: Record<string, Partial<Record<Side, SideSummary>>>
  /** the same summaries split by the team's round type (slimmer: top 5 spots, no `read`) */
  by_round_type?: Partial<Record<RoundType, Record<string, Partial<Record<Side, SideSummary>>>>>
  /** match scope: the games in this sample (newest first) + summable per-game cells (utilityScope.ts) */
  games?: UtilityGame[]
  zones?: [string, string][] // [callout name, region]
  per_game?: Record<string, Record<string, Partial<Record<Side, Partial<Record<RoundType, GameCell>>>>>>
  note: string
}

export interface UtilityGame {
  key: string // `${seriesId}_${gameNumber}`
  date: string
  event: string
  patch?: string | null
  opponent: string
  score: [number, number] // [this team, opponent]
  won: boolean
  rounds: Partial<Record<RoundType, Partial<Record<Side, number>>>>
}

/** [casts, buy-phase casts, setup casts, rounds with a cast, heatmap [col,row,n][], zones [zoneIdx, casts, rounds][]] */
export type GameCell = [number, number, number, number, [number, number, number][], [number, number, number][]]

/** One row of public-data/utility/{team}/index.json: a map + agent we have utility data for. */
export interface UtilityEntry {
  map: string
  agent: string
  file: string
  maps: number
  rounds: Partial<Record<Side, number>>
  casts: number
  players: string[]
  abilities: Record<string, Partial<Record<Side, number>>>
  /** maps per patch */
  patches?: Record<string, number>
}

/** Raw cast points ([x, y, inBuyPhase, roundType, gameKey]); only exists on a machine that ran the pipeline. */
export interface LocalPoints {
  points: Record<string, Partial<Record<Side, [number, number, number, RoundType?, string?][]>>>
}

// ---------------------------------------------------------------- reference data (valorant-api.com)

export interface MapRef {
  name: string
  minimap: string
  thumb: string
  splash: string
  callouts: { name: string; x: number; y: number }[]
}
export interface AgentRef {
  name: string
  role: 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel'
  icon: string
  abilities: Record<string, string>
}

// public-data/ is built locally by `make data` (it's derived from the licensed GRID data, so it's never committed).
// On a fresh clone the folder doesn't exist yet: the globs then match nothing and HAS_DATA is false, so the app
// shows a "run make data" message instead of crashing.
export const TEAMS = one<TeamSummary[]>(import.meta.glob('@data/teams/index.json', { eager: true, import: 'default' }), [])
export const MAPS = one<Record<string, MapRef>>(import.meta.glob('@data/maps.json', { eager: true, import: 'default' }), {})
export const AGENTS = one<Record<string, AgentRef>>(import.meta.glob('@data/agents.json', { eager: true, import: 'default' }), {})
export const HAS_DATA = TEAMS.length > 0
export const teamById = (id: string) => TEAMS.find((t) => t.id === id)

/** import.meta.glob of a single file -> its content, or `fallback` if the file isn't there (glob keeps the '@data' alias type-free). */
function one<T>(mods: Record<string, unknown>, fallback: T): T {
  return (Object.values(mods)[0] as T | undefined) ?? fallback
}

// ---------------------------------------------------------------- loading

// Per-team overview files: URL of each emitted asset, fetched on demand.
const teamUrls = import.meta.glob<string>(['@data/teams/*.json', '!@data/teams/index.json'], {
  query: '?url',
  import: 'default',
  eager: true,
})
const utilityIndexUrls = import.meta.glob<string>('@data/utility/*/index.json', {
  query: '?url',
  import: 'default',
  eager: true,
})
const utilityUrls = import.meta.glob<string>(['@data/utility/*/*.json', '!@data/utility/*/index.json'], {
  query: '?url',
  import: 'default',
  eager: true,
})

const byPathSuffix = <T,>(mods: Record<string, T>, suffix: string) =>
  Object.entries(mods).find(([path]) => path.endsWith(suffix))?.[1]

const cache = new Map<string, Promise<unknown>>()
function fetchJson<T>(url: string | undefined): Promise<T | null> {
  if (!url) return Promise.resolve(null)
  if (!cache.has(url)) {
    cache.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    )
  }
  return cache.get(url) as Promise<T | null>
}

export const loadTeam = (id: string) => fetchJson<TeamFile>(byPathSuffix(teamUrls, `/teams/${id}.json`))

const statsUrls = import.meta.glob<string>('@data/stats/*.json', { query: '?url', import: 'default', eager: true })
/** Players, first contact and weapon (Operator, Odin, ...) aggregates for one team (null if the pipeline step hasn't run). */
export const loadStats = (id: string) => fetchJson<StatsFile>(byPathSuffix(statsUrls, `/stats/${id}.json`))

/** What utility data exists for a team (map x agent). Teams without any have no index file: []. */
export const loadUtilityIndex = async (teamId: string): Promise<UtilityEntry[]> =>
  (await fetchJson<{ entries: UtilityEntry[] }>(byPathSuffix(utilityIndexUrls, `/utility/${teamId}/index.json`)))
    ?.entries ?? []

export const loadUtility = (teamId: string, file: string) =>
  fetchJson<UtilityFile>(byPathSuffix(utilityUrls, `/utility/${teamId}/${file}`))

/** Load the git-ignored per-cast points. Returns null if they aren't there (e.g. on the public site). */
export async function loadLocalPoints(teamId: string, file: string): Promise<LocalPoints | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}local/utility/${teamId}/${file}`)
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null
    return (await res.json()) as LocalPoints
  } catch {
    return null
  }
}

/** Per-kill positions with one gun for the Pinpoint view; null on the public site (they're never deployed). */
export async function loadLocalWeapon(gun: string, teamId: string): Promise<LocalWeaponKill[] | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}local/weapons/${encodeURIComponent(gun)}/${teamId}.json`)
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null
    return ((await res.json()) as { kills: LocalWeaponKill[] }).kills
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- formatting helpers

export const titleCase = (s: string) => s.replace(/(^|[-\s])(\w)/g, (_, sep, c) => (sep ? ' ' : '') + c.toUpperCase())
export const agentName = (a: string) => AGENTS[a]?.name ?? titleCase(a)
export const mapName = (m: string) => MAPS[m]?.name ?? titleCase(m)
/** GRID weapon id -> display name ('operator' -> 'Operator', 'odin' -> 'Odin'). */
export const weaponName = (w: string) => titleCase(w)
export const abilityName = (agent: string, ability: string) => AGENTS[agent]?.abilities[ability] ?? titleCase(ability)
export const pctText = (p: number | null | undefined) => (p == null ? '–' : `${Math.round(p)}%`)
export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const monthYear = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
