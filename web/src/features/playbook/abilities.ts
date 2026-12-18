// Specific ability markers: which footprint (shape) each VALORANT ability draws as on a board, and its default size.
// Ability ids are the GRID / Recon ids (the valorant-api.com display name in kebab case: 'toxic-screen', 'frag-ment'),
// the same keys as AGENTS[agent].abilities, so names match the Utility tab. Names + icons come from /api/meta (kit).
// An ability missing here (a brand-new agent) still works: it draws as 'other' at the default size.

import { AGENTS, abilityName, agentName, type AbilityRef } from '../../lib/data'
import type { UtilKind, UtilityItem } from './types'

/** [footprint, default radius in minimap units (walls: half the length)]; radius omitted = the footprint's default. */
const FOOTPRINT: Record<string, [UtilKind, number?]> = {
  // controllers
  'shrouded-step': ['other'], paranoia: ['flash', 0.03], 'dark-cover': ['smoke'], 'from-the-shadows': ['other'],
  'snake-bite': ['molly', 0.025], 'poison-cloud': ['smoke'], 'toxic-screen': ['wall', 0.2], "viper's-pit": ['smoke', 0.08],
  'stim-beacon': ['other', 0.03], incendiary: ['molly', 0.025], 'sky-smoke': ['smoke'], 'orbital-strike': ['molly', 0.05],
  'nova-pulse': ['stun', 0.025], nebula: ['smoke', 0.03], 'gravity-well': ['stun', 0.025], 'cosmic-divide': ['wall', 0.3],
  'nebula-dissipate': ['smoke', 0.03],
  'high-tide': ['wall', 0.18], 'storm-surge': ['flash', 0.03], cove: ['smoke'], reckoning: ['stun', 0.1],
  'pick-me-up': ['other'], ruse: ['smoke'], meddle: ['stun', 0.025], 'not-dead-yet': ['other'],
  'm-pulse': ['stun', 0.03], waveform: ['smoke'], harmonize: ['other'], bassquake: ['stun', 0.1],
  // initiators
  'owl-drone': ['recon', 0.03], 'shock-bolt': ['molly', 0.018], 'recon-bolt': ['recon', 0.06], "hunter's-fury": ['wall', 0.25],
  flashpoint: ['flash'], 'fault-line': ['stun', 0.03], aftershock: ['molly', 0.02], 'rolling-thunder': ['stun', 0.1],
  regrowth: ['other', 0.03], trailblazer: ['stun', 0.025], 'guiding-light': ['flash'], seekers: ['recon', 0.04],
  'frag-ment': ['molly', 0.022], 'flash-drive': ['flash'], 'zero-point': ['recon', 0.05], 'null-cmd': ['stun', 0.12],
  prowler: ['flash'], seize: ['stun', 0.025], haunt: ['recon', 0.05], nightfall: ['stun', 0.1],
  'mosh-pit': ['molly', 0.025], wingman: ['stun', 0.02], dizzy: ['flash'], thrash: ['stun', 0.03],
  'stealth-drone': ['recon', 0.03], 'special-delivery': ['stun', 0.025], 'guided-salvo': ['molly', 0.022], armageddon: ['molly', 0.06],
  // sentinels
  trapwire: ['trap', 0.025], 'cyber-cage': ['smoke', 0.028], spycam: ['recon', 0.03], 'neural-theft': ['recon', 0.03],
  nanoswarm: ['molly', 0.018], alarmbot: ['trap', 0.02], turret: ['trap', 0.025], lockdown: ['stun', 0.12],
  'barrier-orb': ['wall', 0.03], 'slow-orb': ['stun', 0.03], 'healing-orb': ['other'], resurrection: ['other'],
  trademark: ['trap', 0.02], headhunter: ['other'], rendezvous: ['other', 0.03], 'tour-de-force': ['other'],
  'sonic-sensor': ['trap', 0.02], 'barrier-mesh': ['wall', 0.04], gravnet: ['stun', 0.025], annihilation: ['wall', 0.15],
  razorvine: ['molly', 0.03], shear: ['wall', 0.035], 'arc-rose': ['flash'], 'steel-garden': ['stun', 0.08],
  chokehold: ['stun', 0.025], interceptor: ['trap', 0.03], crosscut: ['other'], evolution: ['other'],
  // duelists
  'hot-hands': ['molly', 0.022], blaze: ['wall', 0.05], curveball: ['flash'], 'run-it-back': ['other'],
  cloudburst: ['smoke', 0.025], updraft: ['other'], tailwind: ['other'], 'blade-storm': ['other'],
  'boom-bot': ['other'], 'blast-pack': ['other'], 'paint-shells': ['molly', 0.022], showstopper: ['molly', 0.03],
  leer: ['flash'], devour: ['other'], dismiss: ['other'], empress: ['other'],
  'fast-lane': ['wall', 0.12], 'relay-bolt': ['stun', 0.025], 'high-gear': ['other'], overdrive: ['other'],
  fakeout: ['other'], blindside: ['flash'], gatecrash: ['other'], 'dimensional-drift': ['other'],
  contingency: ['wall', 0.06], undercut: ['stun', 0.02], 'double-tap': ['other'], 'kill-contract': ['other'],
  saturate: ['stun', 0.025], refract: ['other'], lightspeed: ['other'], 'convergent-paths': ['stun', 0.1],
  flashbulb: ['flash'], displacement: ['stun', 0.025], flow: ['other'], suspension: ['stun', 0.06],
}

/** The agent's placeable abilities, C Q E X (empty if the API is older than the kit field). */
export const kitOf = (agent: string): AbilityRef[] => AGENTS[agent]?.kit ?? []

export const abilityRef = (agent: string | undefined, ability: string | undefined): AbilityRef | undefined =>
  agent && ability ? kitOf(agent).find((k) => k.id === ability) : undefined

/** The footprint kind an ability draws as ('other' if we don't know it). */
export const footprintOf = (ability: string): UtilKind => FOOTPRINT[ability]?.[0] ?? 'other'

/** Default size of an ability's footprint; `fallback` = the footprint kind's own default. */
export const abilityRadius = (ability: string, fallback: number): number => FOOTPRINT[ability]?.[1] ?? fallback

/** Footprints you can turn: walls and tripwire-style traps. */
export const hasAngle = (util: UtilKind) => util === 'wall' || util === 'trap'

/** 'Viper · Toxic Screen' for a specific ability; '' for an old generic marker. */
export function abilityLabel(it: Pick<UtilityItem, 'agent' | 'ability'>): string {
  if (!it.agent || !it.ability) return ''
  return `${agentName(it.agent)} · ${abilityRef(it.agent, it.ability)?.name ?? abilityName(it.agent, it.ability)}`
}
