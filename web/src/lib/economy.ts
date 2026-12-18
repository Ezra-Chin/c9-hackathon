// Round type (how much a team spent that round), shared by the Utility tab, Match Utility and the
// Match Viewer. The labels themselves come from pipeline/economy.py; keep the thresholds in sync.
// "bonus" is a filter on top of the four types: the team's round 3 / 15 after it won the pistol AND the
// conversion round (a bonus round is also eco / force / full buy, so its counts are never added to "all").

import type { RoundType } from './data'

export type RoundTypeFilter = 'all' | RoundType | 'bonus'

export const ROUND_TYPES: RoundType[] = ['pistol', 'eco', 'force', 'full']
/** every filter value a URL may carry (?rt=) */
export const ROUND_FILTERS: RoundTypeFilter[] = ['all', ...ROUND_TYPES, 'bonus']
export const ROUND_TYPE_LABEL: Record<RoundTypeFilter, string> = { all: 'All', pistol: 'Pistol', eco: 'Eco', force: 'Force', full: 'Full buy', bonus: 'Bonus' }
export const ROUND_TYPE_TAG: Record<RoundType, string> = { pistol: 'PISTOL', eco: 'ECO', force: 'FORCE', full: 'FULL' }

/** ?rt= value -> filter ('all' for anything else) */
export const roundFilterOf = (v: string | null | undefined): RoundTypeFilter => ((ROUND_FILTERS as string[]).includes(v ?? '') ? (v as RoundTypeFilter) : 'all')

/** Does a per-type key (round type or "bonus") count for this filter? "all" = the four types, never "bonus". */
export const typeCounts = (rt: RoundTypeFilter, key: string) => (rt === 'all' ? key !== 'bonus' : key === rt)
