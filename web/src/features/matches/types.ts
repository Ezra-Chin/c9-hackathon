// Types + loading for the files written by pipeline/build_match.py.
// Those files are per-event match data (licensed GRID data), so they live in the
// git-ignored web/local-data/match/ folder and are only served by `npm run dev`.

export type XY = [number, number] // 0-1 fractions of the minimap image (x across, y down)

export interface Aim {
  d: XY // unit direction on the minimap image
  to: string // callout ~12 m along the aim ("looking toward")
  pitch: number // degrees, + = up
}

export interface Cast {
  id: number
  t: number // seconds since the barriers dropped (negative = buy phase)
  p: string // player id
  ab: string // ability id
  slot: string | null
  xy: XY
  aim: Aim | null
  src: 'sup' | 'grid' // where the position came from (supplement 3D pos or GRID event pos)
  at: string // nearest callout
  notInGrid?: boolean
}

export interface Kill {
  t: number
  k: string
  v: string
  w: string | null
  kxy: XY | null
  vxy: XY | null
  at: string
}

export interface SpikeEvent {
  t: number
  type: 'plant' | 'defuse' | 'explode'
  p: string
  xy: XY | null
  at: string
}

export interface FirstDamage {
  t: number
  a: string
  v: string
  src: string | null
  amt: number
  axy: XY | null
  vxy: XY | null
  at: string
}

export interface Involved {
  p: string
  xy: XY
  t: number
  what: string
}

export interface FirstContact {
  kill: number
  involved: Involved[]
  utility: number[] // cast ids in the 10 s before the first kill
  winner: string | null // team that got the first kill
}

export interface Round {
  n: number
  sides: Record<string, 'attacker' | 'defender' | null>
  winner: string | null
  winType: string | null
  buyPhase: number
  length: number
  casts: Cast[]
  kills: Kill[]
  spike: SpikeEvent[]
  firstDamage: FirstDamage | null
  firstContact: FirstContact | null
  damageEvents: number
  /** per team: round type from the end-of-buy snapshot (pipeline/economy.py); missing in old files */
  economy?: Record<string, RoundEconomy>
}

export interface RoundEconomy {
  type: 'pistol' | 'eco' | 'force' | 'full' | null
  avg: number | null // average loadout value per player at the end of the buy phase
  bonus: boolean // round 2/14 after winning the pistol, on cheap guns
}

export interface Team {
  id: string
  name: string
  score: number
}

export interface Player {
  name: string
  team: string
  agent: string
  agentName: string
}

export interface GameFile {
  seriesId: string
  gameId: string
  gameNumber: number
  event: string
  stage: string
  date: string
  /** game version, e.g. "12.07" (null if GRID didn't say) */
  patch?: string | null
  map: { name: string; image: string; callouts: { name: string; xy: XY }[] }
  teams: Team[]
  winner: string
  players: Record<string, Player>
  abilityNames: Record<string, string>
  rounds: Round[]
  settings: { involvedWindowS: number; utilityWindowS: number }
}

export interface IndexEntry {
  file: string
  seriesId: string
  gameNumber: number
  map: string
  teams: Team[]
  winner: string
  rounds: number
  date: string
  patch?: string | null
  event: string
  stage: string
}

export interface MatchIndex {
  focusTeams: string[]
  games: IndexEntry[]
}

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}local/match/${path}`)
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** null = no local data (e.g. the public site, or the pipeline hasn't been run). */
export const loadMatchIndex = () => getJson<MatchIndex>('index.json')
export const loadGame = (file: string) => getJson<GameFile>(file)

/** Round clock: 0:00 is when the barriers drop; buy phase is shown as "buy". */
export function clock(t: number): string {
  if (t < 0) return `buy ${fmt(-t)}`
  return fmt(t)
}
function fmt(s: number) {
  const m = Math.floor(s / 60)
  const r = Math.floor(s % 60)
  return `${m}:${String(r).padStart(2, '0')}`
}

export const titleCase = (s: string) => s.replace(/(^|[-\s_])(\w)/g, (_, sep, c) => (sep ? ' ' : '') + c.toUpperCase())
