// Maps tab → one map → "Spike": where this team plants (site split, plant spots, time of plant), how often they
// win after planting, and how they do on defense once the opponent plants (retakes, defuses), each next to the
// league baseline (every team on this map, same patches and round type). Data: /api/spike/{team} (aggregates).

import { useEffect, useState } from 'react'
import { Heatmap } from '../../components/Heatmap'
import { Minimap, SampleWarn, Stat } from '../../components/ui'
import { RoundTypeSeg } from '../../components/RoundTypeSeg'
import { mapName, pctText, type RoundType } from '../../lib/data'
import { ROUND_TYPE_LABEL, type RoundTypeFilter } from '../../lib/economy'
import { loadSpike, type Rate, type SpikeFile, type SpikeSite } from '../../lib/insights'
import { usePatch } from '../../lib/patchContext'
import { href, navigate } from '../../lib/state'
import { ConfBadge, VsLeague } from '../team/KeyFindings'

const SMALL = 15

export function SpikePanel({ teamId, map, query }: { teamId: string; map: string; query: Record<string, string> }) {
  const { sel, note } = usePatch()
  const rt = (['pistol', 'eco', 'force', 'full'].includes(query.rt) ? query.rt : 'all') as RoundTypeFilter
  const key = `${teamId}|${sel ? [...sel].sort().join(',') : 'all'}|${rt}`
  const [state, setState] = useState<{ key: string; data: SpikeFile | null } | null>(null)
  useEffect(() => {
    let live = true
    loadSpike(teamId, sel, rt as RoundType | 'all').then((data) => live && setState({ key, data }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // a finding's "Evidence" link (?view=spike) scrolls here
  useEffect(() => {
    if (query.view === 'spike' && state?.key === key) document.getElementById('spike')?.scrollIntoView({ block: 'start' })
  }, [query.view, state, key])
  const setRt = (v: RoundTypeFilter) => navigate(href(teamId, 'maps', [map], { ...query, rt: v === 'all' ? undefined : v, view: undefined }), true)

  const data = state?.key === key ? state.data : undefined
  const m = data?.maps[map]
  const rtWord = rt === 'all' ? '' : ` ${ROUND_TYPE_LABEL[rt].toLowerCase()}`
  return (
    <section className="section" id="spike">
      <div className="section-head">
        <h2>Spike on {mapName(map)}</h2>
        <RoundTypeSeg value={rt} onChange={setRt} />
      </div>
      {data === undefined ? (
        <p className="dim">Loading spike numbers…</p>
      ) : !m ? (
        <div className="card empty">
          <h3>No{rtWord} rounds on {mapName(map)}</h3>
          <p>Nothing to count with these filters{note && ` (${note})`}.</p>
        </div>
      ) : (
        <>
          <section className="stats">
            <Stat k="Plant rate" v={pctText(m.attack.plant_rate.pct)} sub={vsText(m.attack.plant_rate, 'attack rounds with a plant')} />
            <Stat k="Win after planting" v={pctText(m.attack.post_plant.pct)} tone="accent" sub={vsText(m.attack.post_plant, 'post-plant rounds won')} />
            <Stat
              k="Time of plant"
              v={m.attack.time.median == null ? '–' : `${Math.round(m.attack.time.median)} s`}
              sub={`median after barriers drop · league ${m.attack.time.league_median == null ? '–' : `${Math.round(m.attack.time.league_median)} s`}`}
            />
            <Stat k="Retake win" v={pctText(m.defense.retake.pct)} tone="warm" sub={vsText(m.defense.retake, 'rounds won after the opponent planted')} />
            <Stat k="Defuses" v={m.defense.defuses.k} sub={`${pctText(m.defense.defuses.pct)} of ${m.defense.opp_plants} opponent plants · league ${pctText(m.defense.defuses.league_pct)}`} />
          </section>

          <section className="spike-grid">
            <div className="side-col">
            <div className="card map-card">
              <div className="map-head">
                <h2>Where they plant</h2>
                <span>
                  {m.attack.plants} plants in {m.attack.rounds}
                  {rtWord} attack rounds{m.attack.plants < SMALL && <SampleWarn>few plants</SampleWarn>}
                </span>
              </div>
              <Minimap map={map} callouts={false}>
                <Heatmap bins={m.attack.heatmap.bins} cells={m.attack.heatmap.cells} />
                {m.attack.zones.slice(0, 4).map((z, i) => (
                  <div key={z.zone} className="spot-num" style={{ left: `${z.x * 100}%`, top: `${z.y * 100}%` }}>
                    {i + 1}
                  </div>
                ))}
              </Minimap>
              <div className="fc-legend">
                {m.attack.zones.slice(0, 4).map((z, i) => (
                  <span key={z.zone}>
                    <b>{i + 1}</b> {z.zone}{' '}
                    <span className="dim">
                      {z.count} ({pctText(z.pct)}) · won {z.won}
                    </span>
                  </span>
                ))}
              </div>
              <div className="map-legend">
                <span>
                  Fewer<span className="ramp" />
                  More · plant spots (coarse 40×40 grid); numbers = nearest callout zones
                </span>
              </div>
            </div>
            <div className="card list-card">
              <h2>After they plant (attack)</h2>
              <div className="sub">Attack rounds won after planting vs every team's plants on {mapName(map)}</div>
              <div className="rate-row">
                <span>All sites</span>
                <VsLeague r={m.attack.post_plant} />
                <ConfBadge conf={m.attack.post_plant.conf} />
              </div>
              <SiteRows sites={m.attack.sites} won />
            </div>
            </div>

            <div className="side-col">
              <div className="card list-card">
                <h2>Site split on attack</h2>
                <div className="sub">Share of their plants per site vs every team's plants on {mapName(map)}</div>
                <SiteRows sites={m.attack.sites} />
                <h3 className="sub-h">Time of plant</h3>
                <div className="sub">Share of their plants per window vs the league</div>
                {m.attack.time.buckets.map((b) => {
                  const tot = m.attack.time.buckets.reduce((n, x) => n + x.n, 0)
                  const ltot = m.attack.time.buckets.reduce((n, x) => n + x.league, 0)
                  const p = tot ? (100 * b.n) / tot : 0
                  const lp = ltot ? (100 * b.league) / ltot : 0
                  return (
                    <div key={b.label} className="side-bar op-time">
                      <span className="side-label">{b.label}</span>
                      <span className="bar">
                        <span className="good" style={{ width: `${p}%` }} />
                        <span className="vs-tick" style={{ left: `${lp}%` }} />
                      </span>
                      <span className="side-pct">{pctText(tot ? p : null)}</span>
                      <span className="dim small side-n">league {pctText(lp)}</span>
                    </div>
                  )
                })}
              </div>
              <div className="card list-card">
                <h2>On defense once the spike is down</h2>
                <div className="sub">
                  Opponents planted in {m.defense.opp_plants} of {m.defense.rounds}
                  {rtWord} defense rounds (league {pctText(m.defense.opp_plant_rate.league_pct)})
                </div>
                <div className="rate-row">
                  <span>Retake win, all sites</span>
                  <VsLeague r={m.defense.retake} />
                  <ConfBadge conf={m.defense.retake.conf} />
                </div>
                <SiteRows sites={m.defense.sites} won />
                <h3 className="sub-h">Where opponents plant against them</h3>
                <SiteRows sites={m.defense.sites} />
              </div>
            </div>
          </section>
          <p className="footnote">
            <b>How this is counted:</b> a plant's site is the nearest A / B / C callout to where the spike went down. Post-plant win = attack rounds
            they won after planting; retake win = defense rounds they won after the opponent planted (by defuse or by killing everyone before it blew).
            League = every team on {mapName(map)}
            {note ? ` (${note.replace(/ only$/, '')})` : ''}
            {rt !== 'all' ? `, ${ROUND_TYPE_LABEL[rt].toLowerCase()} rounds of the team in question` : ''}. Bars: the team's rate with its 95% interval
            (shaded), the white tick is the league. Confidence: exact binomial test vs the league (high p &lt; 0.001, medium p &lt; 0.01, low p &lt; 0.05;
            otherwise "not significant"). Spots are aggregated (coarse grid, callout zones), never single plants.
          </p>
        </>
      )}
    </section>
  )
}

function vsText(r: Rate, what: string) {
  return `${r.k} of ${r.n} ${what} · league ${pctText(r.league_pct)}`
}

/** One row per site: the site's share of plants, or (won) the round win % after a plant there. */
function SiteRows({ sites, won = false }: { sites: SpikeSite[]; won?: boolean }) {
  if (!sites.length || !sites[0].n) return <div className="dim small">No plants with these filters.</div>
  return (
    <>
      {sites.map((s) => {
        const r = won ? s.won : s
        return (
          <div key={s.site} className="rate-row">
            <span className="site-tag">
              {s.site}
              {won && <span className="dim small"> · {s.k} plants</span>}
            </span>
            {r.n ? <VsLeague r={r} /> : <span className="dim small">no plants here</span>}
            {r.n ? <ConfBadge conf={r.conf} /> : <span />}
          </div>
        )
      })}
    </>
  )
}
