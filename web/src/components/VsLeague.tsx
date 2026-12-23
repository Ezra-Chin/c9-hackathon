// Confidence badge + team-vs-league bar, shared by the Spike panel (Maps). Numbers come from the local API
// (pipeline/insights_api.py): a rate for the team next to the same rate for every team (the league baseline).

import { pctText } from '../lib/data'
import { CONF_LABEL, type Confidence, type Rate } from '../lib/insights'
import { ofText } from '../lib/text'

export function ConfBadge({ conf }: { conf: Confidence | null }) {
  if (!conf) return <span className="conf conf-none">not significant</span>
  return (
    <span className={`conf conf-${conf}`} title={CONF_LABEL[conf]}>
      {conf}
    </span>
  )
}

/** Team rate (bar + 95% interval whisker) against the league rate (tick). */
export function VsLeague({ r, label = 'league' }: { r: Rate; label?: string }) {
  const pct = r.pct ?? 0
  return (
    <div className="vs-league" role="img" aria-label={`${pctText(r.pct)} (${ofText(r.k, r.n)}) vs ${label} ${pctText(r.league_pct)}`}>
      <div className="vs-track">
        <span className="vs-ci" style={{ left: `${r.ci[0]}%`, width: `${Math.max(0.5, r.ci[1] - r.ci[0])}%` }} />
        <span className={r.diff >= 0 ? 'vs-bar up' : 'vs-bar down'} style={{ width: `${pct}%` }} />
        <span className="vs-tick" style={{ left: `${r.league_pct}%` }} />
      </div>
      <div className="vs-nums">
        <b>{pctText(r.pct)}</b>
        <span className="dim">
          {' '}
          ({ofText(r.k, r.n)}) vs {label} {pctText(r.league_pct)}
        </span>
      </div>
    </div>
  )
}
