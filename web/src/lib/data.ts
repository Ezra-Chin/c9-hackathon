// Types + loading for the data the local Recon API (pipeline/api.py) works out live from the DuckDB database.
//
// Everything is fetched from /api/... on the same machine (Vite proxies /api to 127.0.0.1:8787 during `make dev`).
// At start-up the app loads /api/meta (team list + map / agent reference) into TEAMS / MAPS / AGENTS; each team's
// files are fetched when a coach opens that team. After an upload, refreshData() reloads the list and clears the
// cache, so a new match, team or patch shows up without reloading the page.

import type { PatchInfo } from './patch'

export type Side = 'defender' | 'attacker'

// ---------------------------------------------------------------- teams (pipeline/queries/teams.py)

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
  /** patches this team played (oldest first) and summable per-patch counts (pipeline/queries/teams.py patch_slice) */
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

// ---------------------------------------------------------------- stats (pipeline/queries/stats.py)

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

/** One gun on the Weapons tab (operator, odin, ...). Every gun in pipeline/queries/stats.py WEAPONS has this shape. */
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
  /** every team's kills with this gun per map and side (all patches): kills, per timing bucket, and the median
   *  "forward" position that splits aggressive from passive */
  league?: Record<string, Partial<Record<Side, { kills: number; timing: number[]; median_forward: number | null }>>>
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
  /** summable per-patch counts (pipeline/queries/stats.py patch_slice) */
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
  /** first contact per round type of the team (+ "bonus", which repeats rounds of the four types): type -> map -> side */
  fcrt?: Partial<Record<RoundTypeKey, Record<string, Partial<Record<Side, FcSlice>>>>>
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
  /** [map, player, side, first kill, callout ('' = unknown), timing bucket, 1 aggressive | 0 passive | -1 unknown, kills]
   *  (pipeline/queries/aggression.py) */
  agg?: [string, string, Side, Fb, string, number, 1 | 0 | -1, number][]
}

/** One kill with a given gun, both positions; per-event, served by the local API only. */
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

// ---------------------------------------------------------------- utility (pipeline/queries/utility.py)

/** How much a team spent in a round (pipeline/economy.py). */
export type RoundType = 'pistol' | 'eco' | 'force' | 'full'
/** a round type, or "bonus" (round 3 / 15 after winning pistol + conversion; those rounds also count under their type) */
export type RoundTypeKey = RoundType | 'bonus'

export interface Spot {
  label: string // nearest callout, e.g. "C Site"
  toward: string // second-nearest callout, tells same-named spots apart
  region?: string // A / B / C / Mid ... (missing in older utility files)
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
    /** rounds per round type of this team (types add up to `rounds`; "bonus" is extra) */
    rounds_by_type?: Partial<Record<RoundTypeKey, Partial<Record<Side, number>>>>
    casts_by_type?: Partial<Record<RoundTypeKey, number>>
    casts_used: number
  }
  settings: {
    setup_window_s: number
    cluster_radius_m: number
    round_types?: { pistol_rounds: number[]; eco_max: number; full_min: number }
  }
  abilities: Record<string, Partial<Record<Side, SideSummary>>>
  /** the same summaries split by the team's round type (slimmer: top 5 spots, no `read`) */
  by_round_type?: Partial<Record<RoundTypeKey, Record<string, Partial<Record<Side, SideSummary>>>>>
  /** match scope: the games in this sample (newest first) + summable per-game cells (utilityScope.ts) */
  games?: UtilityGame[]
  zones?: [string, string][] // [callout name, region]
  per_game?: Record<string, Record<string, Partial<Record<Side, Partial<Record<RoundTypeKey, GameCell>>>>>>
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
  rounds: Partial<Record<RoundTypeKey, Partial<Record<Side, number>>>>
}

/** [casts, buy-phase casts, setup casts, rounds with a cast, heatmap [col,row,n][], zones [zoneIdx, casts, rounds][]] */
export type GameCell = [number, number, number, number, [number, number, number][], [number, number, number][]]

/** One row of /api/utility/{team}: a map + agent we have utility data for. */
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

/** Raw cast points ([x, y, inBuyPhase, roundType, gameKey, bonus round 0/1]); per-event, served by the local API only. */
export interface LocalPoints {
  points: Record<string, Partial<Record<Side, [number, number, number, RoundType?, string?, number?][]>>>
}

// ---------------------------------------------------------------- reference data (valorant-api.com)

export interface MapRef {
  name: string
  minimap: string
  thumb: string
  splash: string
  /** minimap units (0-1 of the image) per metre in game; missing on an older API */
  scale?: number
  callouts: { name: string; x: number; y: number }[]
}
export interface AgentRef {
  name: string
  role: 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel'
  icon: string
  abilities: Record<string, string>
  /** The kit in key order (C, Q, E, X): ids match `abilities` (GRID ability ids), icons from valorant-api.com. */
  kit?: AbilityRef[]
}
export interface AbilityRef {
  id: string
  name: string
  key: 'C' | 'Q' | 'E' | 'X'
  icon: string
}

// Filled from /api/meta by bootstrap() before the app renders (and again by refreshData() after an upload).
// They are updated in place, so every module that imported them sees the new data.
export const TEAMS: TeamSummary[] = []
export const MAPS: Record<string, MapRef> = {}
export const AGENTS: Record<string, AgentRef> = {}
export const teamById = (id: string) => TEAMS.find((t) => t.id === id)

// ---------------------------------------------------------------- loading

const API = `${import.meta.env.BASE_URL}api`

/** 'ok' = data loaded, 'empty' = the API runs but the database has no matches yet, 'down' = no API. */
export type DataStatus = 'ok' | 'empty' | 'down'

interface Meta {
  version: number
  teams: TeamSummary[]
  maps: Record<string, MapRef>
  agents: Record<string, AgentRef>
}

/** Why the API couldn't serve data although it runs (e.g. the database is locked by DataGrip); '' = it isn't running. */
export let apiError = ''

/** Load the team list + map / agent reference from the local API. */
export async function bootstrap(): Promise<DataStatus> {
  let meta: Meta
  try {
    const res = await fetch(`${API}/meta`, { cache: 'no-store' })
    if (!res.headers.get('content-type')?.includes('json')) return 'down'
    const body = await res.json()
    if (!res.ok) {
      apiError = (body as { error?: string }).error ?? `HTTP ${res.status}`
      return 'down'
    }
    apiError = ''
    meta = body as Meta
  } catch {
    return 'down'
  }
  TEAMS.splice(0, TEAMS.length, ...meta.teams)
  for (const [target, source] of [
    [MAPS, meta.maps],
    [AGENTS, meta.agents],
  ] as [Record<string, unknown>, Record<string, unknown>][]) {
    for (const k of Object.keys(target)) delete target[k]
    Object.assign(target, source)
  }
  localArt()
  warmImages()
  return TEAMS.length ? 'ok' : 'empty'
}

// Map art and agent / ability icons ship with the app (web/public/, from scripts/fetch-assets.mjs), so Recon needs no
// network after install. /api/meta still names the valorant-api.com URLs; they're swapped for the local copies here.
const ASSETS = import.meta.env.BASE_URL
const assetSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
/** The bundled minimap for a map name ('Abyss' -> /maps/abyss.webp). */
export const minimapSrc = (name: string) => `${ASSETS}maps/${assetSlug(name)}.webp`
function localArt() {
  for (const m of Object.values(MAPS)) {
    const s = assetSlug(m.name)
    m.minimap = minimapSrc(m.name)
    m.thumb = `${ASSETS}maps/${s}-thumb.webp`
    m.splash = `${ASSETS}maps/${s}-splash.webp`
  }
  for (const a of Object.values(AGENTS)) {
    const s = assetSlug(a.name)
    a.icon = `${ASSETS}agents/${s}.webp`
    a.kit?.forEach((k) => {
      if (k.icon) k.icon = `${ASSETS}agents/${s}-${assetSlug(k.name)}.webp`
    })
  }
}

// Agent portraits (and then ability icons) are fetched once at start-up, so rosters and the board palette don't pop in
// image by image; AgentIcon shows a neutral tile until its portrait is in.
const loadedImages = new Set<string>()
export const isImageLoaded = (src: string) => loadedImages.has(src)
export const markImageLoaded = (src: string) => void loadedImages.add(src)
function warmImages() {
  const load = (src: string) => {
    if (loadedImages.has(src)) return
    const img = new Image()
    img.onload = () => loadedImages.add(src)
    img.src = src
  }
  const agents = Object.values(AGENTS)
  agents.forEach((a) => load(a.icon))
  const later = () => agents.forEach((a) => a.kit?.forEach((k) => load(k.icon)))
  if ('requestIdleCallback' in window) window.requestIdleCallback(later)
  else setTimeout(later, 500)
}

// The data version: bumps when refreshData() ran (after an upload). main.tsx re-mounts the app on a change.
let version = 0
const listeners = new Set<() => void>()
export const dataVersion = {
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  get: () => version,
}

/** New data in the database (an upload): reload the team list, forget every cached response, re-render. */
export async function refreshData(): Promise<DataStatus> {
  const status = await bootstrap()
  cache.clear()
  version++
  listeners.forEach((fn) => fn())
  return status
}

const cache = new Map<string, Promise<unknown>>()
/** GET /api/{path} as JSON, once per data version (null if it isn't there or the API is down).
 *  Only answers are cached (data or a 404): a failed request (API down, 5xx, not JSON) is forgotten, so the next
 *  call (a "Try again", or opening another page) asks again. */
export function getJson<T>(path: string): Promise<T | null> {
  if (!cache.has(path)) {
    const req: Promise<unknown> = fetch(`${API}/${path}`)
      .then((r) => {
        if (r.ok && r.headers.get('content-type')?.includes('json')) return r.json()
        if (r.status === 404) return null
        throw new Error(`HTTP ${r.status}`)
      })
      .catch(() => {
        if (cache.get(path) === req) cache.delete(path)
        return null
      })
    cache.set(path, req)
  }
  return cache.get(path) as Promise<T | null>
}

const enc = encodeURIComponent

export const loadTeam = (id: string) => getJson<TeamFile>(`teams/${enc(id)}`)

/** Players, first contact and weapon (Operator, Odin, ...) aggregates for one team. */
export const loadStats = (id: string) => getJson<StatsFile>(`stats/${enc(id)}`)

/** What utility data exists for a team (map x agent); [] if none. */
export const loadUtilityIndex = async (teamId: string): Promise<UtilityEntry[]> =>
  (await getJson<{ entries: UtilityEntry[] }>(`utility/${enc(teamId)}`))?.entries ?? []

export const loadUtility = (teamId: string, file: string) => getJson<UtilityFile>(`utility/${enc(teamId)}/${enc(file)}`)

/** The per-cast points for the Dots view (null if not available). */
export const loadLocalPoints = (teamId: string, file: string) => getJson<LocalPoints>(`utility/${enc(teamId)}/${enc(file)}/points`)

/** Per-kill positions with one gun for the Pinpoint view (null if not available). */
export async function loadLocalWeapon(gun: string, teamId: string): Promise<LocalWeaponKill[] | null> {
  return (await getJson<{ kills: LocalWeaponKill[] }>(`weapons/${enc(gun)}/${enc(teamId)}`))?.kills ?? null
}

// ---------------------------------------------------------------- formatting helpers

export const titleCase = (s: string) => s.replace(/(^|[-\s])(\w)/g, (_, sep, c) => (sep ? ' ' : '') + c.toUpperCase())
export const agentName = (a: string) => AGENTS[a]?.name ?? titleCase(a)
export const mapName = (m: string) => MAPS[m]?.name ?? titleCase(m)
/** GRID weapon id -> display name ('operator' -> 'Operator', 'odin' -> 'Odin'). */
export const weaponName = (w: string) => titleCase(w)
export const abilityName = (agent: string, ability: string) => AGENTS[agent]?.abilities[ability] ?? titleCase(ability)
export const pctText = (p: number | null | undefined) => (p == null ? '–' : p > 0 && p < 0.5 ? '<1%' : `${Math.round(p)}%`)
export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const monthYear = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
/** A first–last date span by month: "Oct 2025", "Jan–Aug 2025", "Dec 2024 – Feb 2025". */
export function monthRange(first: string, last: string) {
  const a = new Date(first)
  const b = new Date(last)
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' })
  if (a.getFullYear() !== b.getFullYear()) return `${monthYear(first)} – ${monthYear(last)}`
  if (a.getMonth() !== b.getMonth()) return `${month(a)}–${month(b)} ${b.getFullYear()}`
  return monthYear(last)
}
