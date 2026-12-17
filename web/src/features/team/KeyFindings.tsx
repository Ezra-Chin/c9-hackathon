// Overview "Key findings": the team's strongest data-backed habits, each next to the league baseline (every team on
// the same map / side / agent / patches) with a confidence label. Worked out by the local API
// (pipeline/queries/insights.py); weak or tiny-sample claims never reach this list.

import { useState } from 'react'
import { pctText } from '../../lib/data'
import { href } from '../../lib/state'
import { usePatch } from '../../lib/patchContext'
import { CONF_LABEL, type Confidence, type Finding, type InsightsFile, type Rate } from '../../lib/insights'

export function ConfBadge({ conf }: { conf: Confidence | null }) {
  if (!conf) return <span className="conf conf-none">not significant</span>
  return (
    <span className={`conf conf-${conf}`} title={`${CONF_LABEL[conf]}: see "How findings are picked" below`}>
      {conf}
    </span>
  )
}

/** Team rate (bar + 95% interval whisker) against the league rate (tick). */
export function VsLeague({ r, label = 'league' }: { r: Rate; label?: string }) {
  const pct = r.pct ?? 0
  return (
    <div className="vs-league" role="img" aria-label={`${pctText(r.pct)} (${r.k} of ${r.n}) vs ${label} ${pctText(r.league_pct)}`}>
      <div className="vs-track">
        <span className="vs-ci" style={{ left: `${r.ci[0]}%`, width: `${Math.max(0.5, r.ci[1] - r.ci[0])}%` }} />
        <span className={r.diff >= 0 ? 'vs-bar up' : 'vs-bar down'} style={{ width: `${pct}%` }} />
        <span className="vs-tick" style={{ left: `${r.league_pct}%` }} />
      </div>
      <div className="vs-nums">
        <b>{pctText(r.pct)}</b>
        <span className="dim">
          {' '}
          ({r.k}/{r.n}) vs {label} {pctText(r.league_pct)}
        </span>
      </div>
    </div>
  )
}

const KIND_LABEL: Record<Finding['kind'], string> = {
  gun_side: 'Weapons',
  gun_hold: 'Weapons',
  util_setup: 'Utility setup',
  plant_site: 'Spike: where they plant',
  post_plant: 'Spike: post-plant',
  retake: 'Spike: retakes',
  first_contact: 'First contact',
  map_side: 'Sides',
  pistol: 'Pistols',
}

function findingHref(teamId: string, f: Finding) {
  return href(teamId, f.link.tab, f.link.path ?? [], f.link.query ?? {})
}

export function KeyFindings({ teamId, data }: { teamId: string; data: InsightsFile | null | undefined }) {
  const { note } = usePatch()
  const [more, setMore] = useState(false)
  if (data === undefined) return <section className="section key-findings loading">Working out key findings…</section>
  if (data === null) return null
  const hero = data.findings.filter((f) => f.hero)
  const rest = data.findings.filter((f) => !f.hero)
  return (
    <section className="section key-findings">
      <div className="section-head">
        <h2>Key findings</h2>
        <span className="dim">
          {data.maps} maps · strongest habits vs the league baseline (every team, same map / side / agent{note ? `, ${note.replace(/ only$/, '')}` : ''}) ·
          ranked by evidence
        </span>
      </div>
      {hero.length === 0 ? (
        <div className="card empty">
          <h3>No habit stands out from the league yet</h3>
          <p>
            None of {data.candidates ? `the ${data.candidates}` : 'the'} checks is clearly different from every other team with enough rounds behind it
            {note && ' on these patches'}. Try more patches, or open the tabs for the raw numbers.
          </p>
        </div>
      ) : (
        <div className="finding-grid">
          {hero.map((f, i) => (
            <a key={f.key} className={i === 0 ? 'card finding lead' : 'card finding'} href={findingHref(teamId, f)}>
              <div className="finding-top">
                <span className="eyebrow">{KIND_LABEL[f.kind]}</span>
                <ConfBadge conf={f.stat.conf} />
              </div>
              <div className="finding-head">{f.head}</div>
              <VsLeague r={f.stat} />
              <div className="finding-ev">{f.evidence}</div>
              <div className="finding-foot">
                <span className="dim small">
                  n = {f.stat.n.toLocaleString()} · league n = {f.stat.league_n.toLocaleString()} · p = {fmtP(f.p)}
                </span>
                <span className="habit-link">Evidence →</span>
              </div>
            </a>
          ))}
        </div>
      )}
      {rest.length > 0 && (
        <div className="finding-more">
          <button className="link-btn" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Hide' : 'Show'} {rest.length} more finding{rest.length === 1 ? '' : 's'}
          </button>
          {more && (
            <div className="card list-card">
              {rest.map((f) => (
                <a key={f.key} className="finding-row link-row" href={findingHref(teamId, f)}>
                  <ConfBadge conf={f.stat.conf} />
                  <div>
                    <div className="name">{f.head}</div>
                    <div className="dim small">{f.evidence}</div>
                  </div>
                  <VsLeague r={f.stat} />
                </a>
              ))}
            </div>
          )}
        </div>
      )}
      <p className="footnote">
        <b>How findings are picked:</b> each one is a rate for this team (k of n) next to the same rate for every team in the data on the same map,
        side, agent and patches (the league baseline). A two-sided exact binomial test asks how likely a gap that big would be by chance. Shown only
        when the gap is at least {data.rules.min_diff_pts} points and the test passes:{' '}
        {data.rules.confidence.map((c) => `${c.label} = p < ${c.max_p} with n ≥ ${c.min_n}`).join(', ')}. The bar is the team's rate with its 95% Wilson
        interval (shaded); the white tick is the league. Ranked by surprise (−log₁₀ p) × size of the gap. Utility setups count rounds (a setup in the buy
        phase or the first 15 s), not casts.
      </p>
    </section>
  )
}

function fmtP(p: number) {
  if (p < 0.0001) return '<0.0001'
  return p.toPrecision(1)
}
