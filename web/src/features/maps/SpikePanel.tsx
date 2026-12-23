// Maps tab → one map → "Spike": where this team plants (site split, plant spots, time of plant), how often they
// win after planting, and how they do on defense once the opponent plants (retakes, defuses), each next to the
// league baseline (every team on this map, same patches and round type). Data: /api/spike/{team} (aggregates).

import { useEffect, useState } from 'react'
import { Heatmap } from '../../components/Heatmap'
import { Minimap, SampleWarn, Stat } from '../../components/ui'
import { RoundTypeSeg } from '../../components/RoundTypeSeg'
import { mapName, pctText } from '../../lib/data'
import { ROUND_TYPE_LABEL, roundFilterOf, type RoundTypeFilter } from '../../lib/economy'
import { loadSpike, type Rate, type SpikeFile, type SpikeSite } from '../../lib/insights'
import { usePatch } from '../../lib/patchContext'
import { href, navigate } from '../../lib/state'
import { num, ofText, plural } from '../../lib/text'
import './spike.css'

const SMALL = 15

export function SpikePanel({ teamId, map, query }: { teamId: string; map: string; query: Record<string, string> }) {
  const { sel, note } = usePatch()
  const rt = roundFilterOf(query.rt)
  const base = `${teamId}|${sel ? [...sel].sort().join(',') : 'all'}`
  const key = `${base}|${rt}`
  const [state, setState] = useState<{ key: string; data: SpikeFile | null } | null>(null)
  useEffect(() => {
    let live = true
    loadSpike(teamId, sel, rt).then((data) => live && setState({ key, data }))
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
  // sample sizes on the buttons: the same for every round type, so keep the last ones while the next type loads
  const counts = state?.key.startsWith(`${base}|`) && state.data ? (state.data.round_counts?.[map] ?? null) : undefined
  const count = counts === undefined ? undefined : (t: RoundTypeFilter) => counts?.[t] ?? 0
  const rtWord = rt === 'all' ? '' : ` ${ROUND_TYPE_LABEL[rt].toLowerCase()}`
  return (
    <section className="section" id="spike">
      <div className="section-head">
        <h2>Spike on {mapName(map)}</h2>
        <RoundTypeSeg value={rt} onChange={setRt} count={count} bonus />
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
          <section className="stats four">
            <Stat k="Plant rate" v={pctText(m.attack.plant_rate.pct)} sub={vsText(m.attack.plant_rate, 'attack rounds with a plant')} />
            <Stat k="Win after planting" v={pctText(m.attack.post_plant.pct)} tone="accent" sub={vsText(m.attack.post_plant, 'post-plant rounds won')} />
            <Stat
              k="Time of plant"
              v={m.attack.time.median == null ? '–' : `${Math.round(m.attack.time.median)} s`}
              sub={`median after barriers drop · league ${m.attack.time.league_median == null ? '–' : `${Math.round(m.attack.time.league_median)} s`}`}
            />
            <Stat k="Retake win" v={pctText(m.defense.retake.pct)} tone="warm" sub={retakeText(m.defense.retake, m.defense.defuses.k)} />
          </section>

          <section className="spike-grid">
            <div className="card map-card">
              <div className="map-head">
                <h2>Where they plant</h2>
                <span>
                  {plural(m.attack.plants, 'plant')} in {num(m.attack.rounds)}
                  {rtWord} attack {m.attack.rounds === 1 ? 'round' : 'rounds'}{m.attack.plants < SMALL && <SampleWarn>few plants</SampleWarn>}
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
                      {num(z.count)} ({pctText(z.pct)}) · {num(z.won)} won
                    </span>
                  </span>
                ))}
              </div>
              <div className="map-legend">
                <span>
                  Fewer<span className="ramp" />
                  More
                </span>
              </div>
            </div>

            <div className="side-col">
              <div className="card list-card">
                <h2>Site split on attack</h2>
                <RateRows rows={m.attack.sites.map((x) => ({ label: x.site, count: x.k, r: x }))} />
                <h3 className="sub-h">Time of plant</h3>
                <div className="spike-rates">
                  {m.attack.time.buckets.map((b) => {
                    const tot = m.attack.time.buckets.reduce((n, x) => n + x.n, 0)
                    const ltot = m.attack.time.buckets.reduce((n, x) => n + x.league, 0)
                    const p = tot ? (100 * b.n) / tot : 0
                    const lp = ltot ? (100 * b.league) / ltot : 0
                    return (
                      <div key={b.label} className="spike-rate" title={`${ofText(b.n, tot, 'plant')} · league ${pctText(lp)}`}>
                        <span className="spike-rate-label mono">{b.label}</span>
                        <span className="vs-track">
                          <span className="vs-bar up" style={{ width: `${p}%` }} />
                          <span className="vs-tick" style={{ left: `${lp}%` }} />
                        </span>
                        <b className="spike-rate-pct">{pctText(tot ? p : null)}</b>
                        <span className="dim small spike-rate-league">league {pctText(lp)}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
              <div className="card list-card">
                <h2>After they plant (attack)</h2>
                <RateRows rows={[{ label: 'All', count: m.attack.post_plant.n, r: m.attack.post_plant }, ...siteWon(m.attack.sites)]} />
              </div>
            </div>
          </section>
          <div className="card list-card spike-defense">
            <h2>On defense once the spike is down</h2>
            <div className="sub">
              Opponents planted in {pctText(m.defense.opp_plant_rate.pct)} of{rtWord} defense rounds ({ofText(m.defense.opp_plants, m.defense.rounds)}) · league{' '}
              {pctText(m.defense.opp_plant_rate.league_pct)}
            </div>
            <RateRows rows={[{ label: 'All', count: m.defense.retake.n, r: m.defense.retake }, ...siteWon(m.defense.sites)]} />
          </div>
        </>
      )}
    </section>
  )
}

/** A plain tag only when the row really stands out from the league (confidence from the API); nothing otherwise. */
function StandOut({ r }: { r: Rate }) {
  if (!r.conf) return <span />
  // sits right after 'league 42%', so the word league isn't repeated
  const word = `${r.conf === 'low' ? '' : 'well '}${r.diff >= 0 ? 'above' : 'below'}`
  return <span className={`vs-tag ${r.diff >= 0 ? 'up' : 'down'}`}>{word}</span>
}

/** Rounds won back after the opponent planted; the defuse count only when it differs (it almost never does). */
function retakeText(r: Rate, defuses: number) {
  const won = `${ofText(r.k, r.n, 'opponent plant')} won back${defuses === r.k ? '' : `, ${num(defuses)} defused`}`
  return `${won} · league ${pctText(r.league_pct)}`
}

function vsText(r: Rate, what: string) {
  return `${num(r.k)} of ${num(r.n)} ${what} · league ${pctText(r.league_pct)}`
}

interface RateRowData {
  label: string
  count: number // plants behind the row
  r: Rate
}

/** Per site: the round win % after a plant there. */
const siteWon = (sites: SpikeSite[]): RateRowData[] => sites.map((x) => ({ label: x.site, count: x.k, r: x.won }))

/** One line per row: label · plants | bar with the league tick | % | league %, plus a tag when it stands out. */
function RateRows({ rows }: { rows: RateRowData[] }) {
  if (!rows.length || !rows.some((x) => x.count)) return <div className="dim small">No plants with these filters.</div>
  const tags = rows.some((x) => x.r.n && x.r.conf)
  return (
    <div className={`spike-rates ${tags ? 'tags' : ''}`}>
      {rows.map(({ label, count, r }) => (
        <div key={label} className="spike-rate" title={r.n ? `${ofText(r.k, r.n)} · league ${pctText(r.league_pct)}` : undefined}>
          <span className="spike-rate-label">
            {label}
            <span className="dim"> · {plural(count, 'plant')}</span>
          </span>
          {r.n ? (
            <>
              <span className="vs-track">
                <span className="vs-ci" style={{ left: `${r.ci[0]}%`, width: `${Math.max(0.5, r.ci[1] - r.ci[0])}%` }} />
                <span className={r.diff >= 0 ? 'vs-bar up' : 'vs-bar down'} style={{ width: `${r.pct ?? 0}%` }} />
                <span className="vs-tick" style={{ left: `${r.league_pct}%` }} />
              </span>
              <b className="spike-rate-pct">{pctText(r.pct)}</b>
              <span className="dim small spike-rate-league">league {pctText(r.league_pct)}</span>
              {tags && <StandOut r={r} />}
            </>
          ) : (
            <span className="dim small spike-rate-none">no plants here</span>
          )}
        </div>
      ))}
    </div>
  )
}
