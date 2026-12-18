// Round type (how much a team spent that round), shared by the Utility tab, Match Utility and the
// Match Viewer. The labels themselves come from pipeline/economy.py; keep the thresholds in sync.

import type { RoundType } from './data'

export type RoundTypeFilter = 'all' | RoundType

export const ROUND_TYPES: RoundType[] = ['pistol', 'eco', 'force', 'full']
export const ROUND_TYPE_LABEL: Record<RoundTypeFilter, string> = { all: 'All', pistol: 'Pistol', eco: 'Eco', force: 'Force', full: 'Full buy' }
export const ROUND_TYPE_TAG: Record<RoundType, string> = { pistol: 'PISTOL', eco: 'ECO', force: 'FORCE', full: 'FULL' }
