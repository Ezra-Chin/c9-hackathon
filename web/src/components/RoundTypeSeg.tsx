// All | Pistol | Eco | Force | Full buy filter buttons (Utility tab + Match Utility).

import { ROUND_TYPE_LABEL, ROUND_TYPES, type RoundTypeFilter } from '../lib/economy'

/** All | Pistol | Eco | Force | Full buy buttons. `count(rt)` adds a small sample size to each button. */
export function RoundTypeSeg({ value, onChange, count }: { value: RoundTypeFilter; onChange: (v: RoundTypeFilter) => void; count?: (rt: RoundTypeFilter) => number }) {
  return (
    <div className="seg" title="How much the team spent that round">
      {(['all', ...ROUND_TYPES] as RoundTypeFilter[]).map((rt) => {
        const n = count?.(rt)
        return (
          <button key={rt} className={value === rt ? 'on' : ''} aria-pressed={value === rt} onClick={() => onChange(rt)}>
            {ROUND_TYPE_LABEL[rt]}
            {n !== undefined && <span className="seg-n">{n}</span>}
          </button>
        )
      })}
    </div>
  )
}
