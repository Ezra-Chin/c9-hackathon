// All | Pistol | Eco | Force | Full buy (| Bonus) filter buttons (Utility tab, Match Utility, map page).

import { ROUND_TYPE_LABEL, ROUND_TYPES, type RoundTypeFilter } from '../lib/economy'

/** All | Pistol | Eco | Force | Full buy buttons, plus Bonus with `bonus`. `count(rt)` adds a small sample size to each button. */
export function RoundTypeSeg({
  value,
  onChange,
  count,
  bonus = false,
}: {
  value: RoundTypeFilter
  onChange: (v: RoundTypeFilter) => void
  count?: (rt: RoundTypeFilter) => number
  bonus?: boolean
}) {
  const types: RoundTypeFilter[] = ['all', ...ROUND_TYPES, ...(bonus ? (['bonus'] as const) : [])]
  return (
    <div className="seg" title="How much the team spent that round (Bonus: round 3 / 15 after winning pistol + conversion)">
      {types.map((rt) => {
        const n = count?.(rt)
        return (
          <button key={rt} className={value === rt ? 'on' : ''} aria-pressed={value === rt} disabled={n === 0 && value !== rt} onClick={() => onChange(rt)}>
            {ROUND_TYPE_LABEL[rt]}
            {n !== undefined && <span className="seg-n">{n}</span>}
          </button>
        )
      })}
    </div>
  )
}
