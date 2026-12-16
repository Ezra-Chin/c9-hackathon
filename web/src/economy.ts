// Round type (how much a team spent that round), shared by the Utility tab, Match Utility and the
// Match Viewer. The labels themselves come from pipeline/economy.py; keep the thresholds in sync.

import type { RoundType } from './data'

export type RoundTypeFilter = 'all' | RoundType

export const ROUND_TYPES: RoundType[] = ['pistol', 'eco', 'force', 'full']
export const ROUND_TYPE_LABEL: Record<RoundTypeFilter, string> = { all: 'All', pistol: 'Pistol', eco: 'Eco', force: 'Force', full: 'Full buy' }
export const ROUND_TYPE_TAG: Record<RoundType, string> = { pistol: 'PISTOL', eco: 'ECO', force: 'FORCE', full: 'FULL' }

// defaults = pipeline/economy.py (the utility files also carry them in settings.round_types)
export const ECO_MAX = 1000
export const FULL_MIN = 3900

const k = (n: number) => n.toLocaleString('en-US')

/** One-line explanation for footnotes. */
export function roundTypeNote(ecoMax = ECO_MAX, fullMin = FULL_MIN) {
  return (
    `Round type = how much the team spent, from each player's loadout value (guns + shields + abilities) when the buy phase ends: ` +
    `Pistol = rounds 1 and 13; Eco = under ${k(ecoMax)} a player on average; Force = ${k(ecoMax)}–${k(fullMin - 1)}; ` +
    `Full buy = ${k(fullMin)}+ (rifle or Op and heavy shields). "Bonus" = round 2/14 after winning the pistol, on cheap guns.`
  )
}
