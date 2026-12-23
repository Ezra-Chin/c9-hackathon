// Specific ability markers: which footprint (shape) each VALORANT ability draws as on a board, and its real size.
// Ability ids are the GRID / Recon ids (the valorant-api.com display name in kebab case: 'toxic-screen', 'frag-ment'),
// the same keys as AGENTS[agent].abilities, so names match the Utility tab. Names + icons come from /api/meta (kit).
// An ability missing here (a brand-new agent) still works: it draws as 'other' at the default size.
//
// Sizes are in METRES, as in the game (VALORANT Fandom wiki stat tables / game files, checked against patch notes up
// to 13.11, Dec 2026). They're turned into minimap units with the map's own scale (MAPS[map].scale, from
// valorant-api.com's xMultiplier), so a 4.1 m smoke is 4.1 m on every map.
//   r      circle: radius of the area (smoke, molly, concuss, slow, reveal / detection range)
//   len    walls and strips: full length (drawn centred on the click, turned with the angle slider)
//   w      strip width (Fault Line, Nightfall, ...); missing = a thin wall
//   arc    a cone of `arc` degrees with radius r, pointing along the angle (Bassquake)
//   cross  two strips at right angles (Barrier Mesh)
//   whole  a wall across the whole map (Cosmic Divide)
//   none of these = no area on the map (dashes, teleports, flashes, guns): a small marker

import { AGENTS, MAPS, abilityName, agentName, type AbilityRef } from '../../lib/data'
import type { UtilKind, UtilityItem } from './types'

interface Size {
  r?: number
  len?: number
  w?: number
  arc?: number
  cross?: true
  whole?: true
}

const FOOTPRINT: Record<string, [UtilKind, Size?]> = {
  // controllers
  'shrouded-step': ['other'], paranoia: ['flash', { len: 25, w: 8.6 }], 'dark-cover': ['smoke', { r: 4.1 }], 'from-the-shadows': ['other'],
  'snake-bite': ['molly', { r: 4.5 }], 'poison-cloud': ['smoke', { r: 4.5 }], 'toxic-screen': ['wall', { len: 60 }], "viper's-pit": ['smoke', { r: 9 }],
  'stim-beacon': ['other', { r: 6 }], incendiary: ['molly', { r: 4.5 }], 'sky-smoke': ['smoke', { r: 4.15 }], 'orbital-strike': ['molly', { r: 9 }],
  'nova-pulse': ['stun', { r: 4.75 }], nebula: ['smoke', { r: 4.75 }], 'gravity-well': ['stun', { r: 4.75 }], 'cosmic-divide': ['wall', { whole: true }],
  'nebula-dissipate': ['smoke', { r: 4.75 }],
  'high-tide': ['wall', { len: 60 }], 'storm-surge': ['flash', { r: 6 }], cove: ['smoke', { r: 4.6 }], reckoning: ['stun', { len: 34, w: 21 }],
  'pick-me-up': ['other'], ruse: ['smoke', { r: 4 }], meddle: ['stun', { r: 4 }], 'not-dead-yet': ['other'],
  'm-pulse': ['stun', { r: 5.5 }], waveform: ['smoke', { r: 4.72 }], harmonize: ['other'], bassquake: ['stun', { r: 40, arc: 60 }],
  // initiators
  'owl-drone': ['recon'], 'shock-bolt': ['molly', { r: 4 }], 'recon-bolt': ['recon', { r: 30 }], "hunter's-fury": ['wall', { len: 66, w: 3.52 }],
  flashpoint: ['flash'], 'fault-line': ['stun', { len: 56, w: 8 }], aftershock: ['molly', { r: 3 }], 'rolling-thunder': ['stun', { len: 32, w: 18 }],
  regrowth: ['other', { r: 18 }], trailblazer: ['stun', { r: 3.5 }], 'guiding-light': ['flash'], seekers: ['recon'],
  'frag-ment': ['molly', { r: 4 }], 'flash-drive': ['flash'], 'zero-point': ['recon', { r: 15 }], 'null-cmd': ['stun', { r: 42.5 }],
  prowler: ['flash'], seize: ['stun', { r: 6.58 }], haunt: ['recon', { r: 30 }], nightfall: ['stun', { len: 40, w: 20 }],
  'mosh-pit': ['molly', { r: 6.2 }], wingman: ['stun'], dizzy: ['flash'], thrash: ['stun', { r: 5 }],
  'stealth-drone': ['recon', { r: 16 }], 'special-delivery': ['stun', { r: 5.25 }], 'guided-salvo': ['molly', { r: 4.5 }], armageddon: ['molly', { len: 32, w: 12 }],
  // sentinels
  trapwire: ['trap', { len: 15, w: 0.4 }], 'cyber-cage': ['smoke', { r: 3.72 }], spycam: ['recon'], 'neural-theft': ['recon'],
  nanoswarm: ['molly', { r: 4.5 }], alarmbot: ['trap', { r: 5.5 }], turret: ['trap'], lockdown: ['stun', { r: 32.5 }],
  'barrier-orb': ['wall', { len: 10.4, w: 1.5 }], 'slow-orb': ['stun', { r: 9 }], 'healing-orb': ['other'], resurrection: ['other'],
  trademark: ['trap', { r: 10 }], headhunter: ['other'], rendezvous: ['other', { r: 18 }], 'tour-de-force': ['other'],
  'sonic-sensor': ['trap', { len: 9, w: 8 }], 'barrier-mesh': ['wall', { len: 20, cross: true }], gravnet: ['stun', { r: 6.5 }], annihilation: ['wall', { len: 40, w: 3 }],
  razorvine: ['molly', { r: 6.25 }], shear: ['wall', { len: 12, w: 1 }], 'arc-rose': ['flash'], 'steel-garden': ['stun', { r: 28 }],
  chokehold: ['stun', { r: 6.58 }], interceptor: ['trap', { r: 18 }], crosscut: ['other', { r: 30 }], evolution: ['other'],
  // duelists
  'hot-hands': ['molly', { r: 4.5 }], blaze: ['wall', { len: 21 }], curveball: ['flash'], 'run-it-back': ['other'],
  cloudburst: ['smoke', { r: 3.35 }], updraft: ['other'], tailwind: ['other'], 'blade-storm': ['other'],
  'boom-bot': ['other', { r: 6 }], 'blast-pack': ['other', { r: 5 }], 'paint-shells': ['molly', { r: 5.5 }], showstopper: ['molly', { r: 7 }],
  leer: ['flash'], devour: ['other'], dismiss: ['other'], empress: ['other'],
  'fast-lane': ['wall', { len: 46.5, w: 3.5 }], 'relay-bolt': ['stun', { r: 5 }], 'high-gear': ['other'], overdrive: ['other'],
  fakeout: ['other'], blindside: ['flash'], gatecrash: ['other'], 'dimensional-drift': ['other'],
  contingency: ['wall', { len: 2.62 }], undercut: ['stun', { len: 34.875, w: 6 }], 'double-tap': ['other'], 'kill-contract': ['other', { len: 36, w: 15 }],
  saturate: ['stun', { r: 6 }], refract: ['other'], lightspeed: ['other'], 'convergent-paths': ['stun', { len: 36, w: 13.5 }],
  flashbulb: ['flash'], displacement: ['stun', { r: 5.75 }], flow: ['other'], suspension: ['stun', { r: 7 }],
}

/** Generic markers (no ability picked): a typical size per footprint, in metres (walls: length). */
const GENERIC: Record<UtilKind, Size> = {
  smoke: { r: 4.1 }, flash: {}, molly: { r: 4.5 }, wall: { len: 16 }, trap: { r: 2 }, recon: { r: 7 }, stun: { r: 4.5 }, other: {},
}

/** Minimap units per metre when a map has no scale (an older API): about the average of the competitive maps. */
const DEFAULT_SCALE = 0.0074
/** Radius of a no-area marker (minimap units): just around the icon badge. */
export const POINT_R = 0.016
/** A whole-map wall: long enough to cross the minimap from anywhere on it. */
const WHOLE_R = 1.5

/** Minimap units per metre on this map. */
export const mapScale = (map: string | undefined): number => (map && MAPS[map]?.scale) || DEFAULT_SCALE

/** The agent's placeable abilities, C Q E X (empty if the API is older than the kit field). */
export const kitOf = (agent: string): AbilityRef[] => AGENTS[agent]?.kit ?? []

export const abilityRef = (agent: string | undefined, ability: string | undefined): AbilityRef | undefined =>
  agent && ability ? kitOf(agent).find((k) => k.id === ability) : undefined

/** The footprint kind an ability draws as ('other' if we don't know it). */
export const footprintOf = (ability: string): UtilKind => FOOTPRINT[ability]?.[0] ?? 'other'

/** The size fields of a marker at true scale on `map`: an ability's real size, or the footprint's typical size. */
export type SizeFields = Pick<UtilityItem, 'radius' | 'width' | 'arc' | 'cross'>
export function sizeFor(ability: string | undefined, util: UtilKind, map: string | undefined): SizeFields {
  const s = (ability && FOOTPRINT[ability] ? FOOTPRINT[ability][1] : GENERIC[util]) ?? {}
  const k = mapScale(map)
  const out: SizeFields = { radius: POINT_R, width: undefined, arc: undefined, cross: undefined }
  if (s.whole) out.radius = WHOLE_R
  else if (s.len) out.radius = (s.len / 2) * k
  else if (s.r) out.radius = s.r * k
  if (s.w) out.width = s.w * k
  if (s.arc) out.arc = s.arc
  if (s.cross) out.cross = true
  return out
}

/** True when a known ability has no area on the map (a dash, a flash pop point, a gun): drawn as a small marker. */
export function isPoint(ability: string | undefined): boolean {
  if (!ability || !FOOTPRINT[ability]) return false
  const s = FOOTPRINT[ability][1]
  return !(s && (s.r || s.len || s.whole))
}

/** True for an ability whose wall crosses the whole map (no size to show or change). */
export const isWhole = (ability: string | undefined): boolean => !!ability && !!FOOTPRINT[ability]?.[1]?.whole

/** Markers you can turn: walls, strips, cones and generic traps (a tripwire line). */
export const hasAngle = (it: Pick<UtilityItem, 'util' | 'width' | 'arc' | 'cross' | 'ability'>) =>
  it.util === 'wall' || it.width != null || it.arc != null || !!it.cross || (it.util === 'trap' && !it.ability)

/** True when the marker is a bar (wall or strip): its radius is half its length. */
export const isBar = (it: Pick<UtilityItem, 'util' | 'width' | 'cross'>) => it.util === 'wall' || it.width != null || !!it.cross

/** A marker's size in metres on `map`: the radius, or the full length of a wall / strip (for the inspector). */
export function metres(it: Pick<UtilityItem, 'util' | 'radius' | 'width' | 'cross'>, map: string | undefined): number {
  const m = it.radius / mapScale(map)
  return isBar(it) ? m * 2 : m
}

/** 'Viper · Toxic Screen' for a specific ability; '' for an old generic marker. */
export function abilityLabel(it: Pick<UtilityItem, 'agent' | 'ability'>): string {
  if (!it.agent || !it.ability) return ''
  return `${agentName(it.agent)} · ${abilityRef(it.agent, it.ability)?.name ?? abilityName(it.agent, it.ability)}`
}
