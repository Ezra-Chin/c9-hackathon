import { useEffect, useState } from 'react'
import { mapName, pctText, shortDate, type MapPoolEntry, type StatsFile, type TeamFile, type WeaponBlock } from '../../lib/data'
import { loadInsights, loadSpike, type InsightsFile, type SpikeFile } from '../../lib/insights'
import { href } from '../../lib/state'
import { usePatch } from '../../lib/patchContext'
import { rankMaps } from '../team/mapRank'
import { keyFindings } from '../team/keyFindings'
import { operatorHolders, summarizeSpike, topPlayers } from './reportModel'
import './scouting.css'

type ReportData = { key: string; insights: InsightsFile | null; spike: SpikeFile | null }

export function ScoutingReport({ team, stats }: { team: TeamFile; stats: StatsFile | null | undefined }) {
  const { sel, note } = usePatch()
  const patchKey = sel === null ? 'all' : [...sel].sort().join(',')
  const key = `${team.team.id}|${patchKey}`
  const [state, setState] = useState<ReportData | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([
      loadInsights(team.team.id, sel).catch(() => null),
      loadSpike(team.team.id, sel, 'all').catch(() => null),
    ]).then(([insights, spike]) => {
      if (live) setState({ key, insights, spike })
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const report = state?.key === key ? state : undefined
  const loading = !report || stats === undefined
  const { best, worst } = rankMaps(team.map_pool)
  const findings = keyFindings(report?.insights) // the same three, same order, as the Overview's Top habits
  const players = stats ? topPlayers(stats.players, 5) : []
  const holders = stats ? operatorHolders(stats.players) : []
  const operator = stats?.weapons?.operator
  const playerRounds = stats?.players.reduce((total, player) => total + player.rounds, 0) ?? 0
  const operatorRounds = stats?.players.reduce((total, player) => total + player.op_rounds, 0) ?? 0
  const overallOperatorPct = playerRounds ? (100 * operatorRounds) / playerRounds : null
  const spike = report?.spike ? summarizeSpike(report.spike.maps) : null
  const [printed] = useState(() => shortDate(new Date().toISOString()))

  return (
    <div className="scouting-report">
      <div className="scout-toolbar card">
        <a href={href(team.team.id, 'overview')}>← Back to team</a>
        <span className="dim small">One-page scouting summary · choose “Save as PDF” in the print dialog</span>
        <button className="primary" disabled={loading} onClick={() => window.print()}>
          Print / Save as PDF
        </button>
      </div>

      <article className="scout-sheet">
        <header className="scout-header">
          <div>
            <div className="eyebrow">Recon · Scouting report</div>
            <h1>{team.team.name}</h1>
            <p className="scout-summary">
              {team.team.league} · {team.team.region} · {team.sample.maps} maps · {team.record.won}-{team.record.lost}
              {note && <> · <b>{note}</b></>} · printed {printed}
            </p>
          </div>
          <div className="scout-sample">
            <span>Rounds</span>
            <b>{team.sample.rounds.toLocaleString()}</b>
          </div>
        </header>

        <div className="scout-grid">
          <section className="scout-panel">
            <SectionTitle title="Map win rates" detail="95% Wilson-ranked · 3+ games" />
            {best ? (
              <>
                <div className="scout-map-pair">
                  <MapRate label="Best" entry={best} tone="good" />
                  {worst && <MapRate label="Weakest" entry={worst} tone="bad" />}
                </div>
                <MapList pool={team.map_pool} />
              </>
            ) : (
              <>
                <p className="scout-empty">No map played 3+ times yet</p>
                <MapList pool={team.map_pool} />
              </>
            )}
          </section>

          <section className="scout-panel scout-findings">
            <SectionTitle title="Key findings" detail="Top evidence-ranked signals" />
            {report === undefined ? (
              <p className="scout-empty">Loading key findings…</p>
            ) : report.insights === null ? (
              <p className="scout-empty">Key findings are unavailable from the local API.</p>
            ) : findings.length ? (
              <ol className="scout-finding-list">
                {findings.map((finding) => (
                  <li key={finding.key}>
                    <b>{finding.head}</b>
                    <span>{finding.evidence}</span>
                    <small>{pctText(finding.stat.pct)} ({finding.stat.k}/{finding.stat.n}) · {finding.stat.conf ?? 'no confidence label'}</small>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="scout-empty">No finding stands out from the league on this patch selection.</p>
            )}
          </section>

          <OperatorPanel stats={stats} holders={holders} operator={operator} overallPct={overallOperatorPct} />

          <section className="scout-panel">
            <SectionTitle title="Spike, post-plant & retake" detail="Weighted across the selected maps" />
            {report === undefined ? (
              <p className="scout-empty">Loading spike statistics…</p>
            ) : report.spike === null ? (
              <p className="scout-empty">Spike statistics are unavailable from the local API.</p>
            ) : (
              <div className="scout-metrics">
                <Metric label="Plant rate" rate={spike!.plant} />
                <Metric label="Post-plant win" rate={spike!.postPlant} />
                <Metric label="Retake win" rate={spike!.retake} />
                <div className="scout-metric">
                  <span>Most common plant site</span>
                  <b>{spike!.topSite ? `${spike!.topSite.site} · ${pctText(spike!.topSite.pct)}` : 'No plants recorded'}</b>
                  {spike!.topSite && <small>{spike!.topSite.count} of {spike!.plant.k} plants</small>}
                </div>
              </div>
            )}
          </section>

          <section className="scout-panel scout-players">
            <SectionTitle title="Top players" detail="Current roster first · ranked by ACS · sample shown" />
            {stats === undefined ? (
              <p className="scout-empty">Loading player statistics…</p>
            ) : stats === null ? (
              <p className="scout-empty">Player statistics are unavailable from the local API.</p>
            ) : players.length ? (
              <table className="scout-player-table">
                <thead>
                  <tr><th>Player</th><th>Maps</th><th>K / D / A</th><th>ACS</th><th>ADR</th><th>Op K</th></tr>
                </thead>
                <tbody>
                  {players.map((player) => (
                    <tr key={player.id}>
                      <td><b>{player.name}</b>{!player.current && <small className="scout-past"> · past roster</small>}</td>
                      <td>{player.maps}</td>
                      <td>{player.k} / {player.d} / {player.a}</td>
                      <td>{player.acs ?? '–'}</td>
                      <td>{player.adr?.toFixed(0) ?? '–'}</td>
                      <td>{player.op_kills}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="scout-empty">No player statistics are available for this team.</p>
            )}
          </section>
        </div>

      </article>
    </div>
  )
}

function SectionTitle({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="scout-section-title">
      <h2>{title}</h2>
      <small>{detail}</small>
    </div>
  )
}

function MapRate({ label, entry, tone }: { label: string; entry: MapPoolEntry; tone: 'good' | 'bad' }) {
  return (
    <div className="scout-map-rate">
      <span>{label}</span>
      <b>{mapName(entry.map)}</b>
      <strong className={tone}>{pctText(entry.win_pct)}</strong>
      <small>{entry.won}-{entry.lost} · {entry.played} maps</small>
    </div>
  )
}

/** Every map they played, most played first: map, record, map win %. */
function MapList({ pool }: { pool: MapPoolEntry[] }) {
  if (!pool.length) return null
  return (
    <ul className="scout-map-list">
      {pool.map((m) => (
        <li key={m.map}>
          <b>{mapName(m.map)}</b>
          <span>{m.won}-{m.lost}</span>
          <span>{pctText(m.win_pct)}</span>
        </li>
      ))}
    </ul>
  )
}

function OperatorPanel({
  stats,
  holders,
  operator,
  overallPct,
}: {
  stats: StatsFile | null | undefined
  holders: ReturnType<typeof operatorHolders>
  operator: WeaponBlock | undefined
  overallPct: number | null
}) {
  return (
    <section className="scout-panel">
      <SectionTitle title="Operator habits" detail="Buy rate and most frequent holders" />
      {stats === undefined ? (
        <p className="scout-empty">Loading Operator statistics…</p>
      ) : stats === null ? (
        <p className="scout-empty">Operator statistics are unavailable from the local API.</p>
      ) : (
        <>
          <div className="scout-op-rates">
            {operator ? (
              <>
                <div><span>Attack buy</span><b>{pctText(operator.held_pct.attacker)}</b><small>{operator.held_rounds.attacker} holds</small></div>
                <div><span>Defense buy</span><b>{pctText(operator.held_pct.defender)}</b><small>{operator.held_rounds.defender} holds</small></div>
              </>
            ) : (
              <div><span>Overall player-round buy rate</span><b>{pctText(overallPct)}</b><small>{stats.players.reduce((n, player) => n + player.op_rounds, 0)} holds</small></div>
            )}
          </div>
          {holders.length ? (
            <ul className="scout-holder-list">
              {holders.map((holder) => (
                <li key={holder.id}><b>{holder.name}</b><span>{pctText(holder.pct)} · {holder.heldRounds}/{holder.rounds} rounds · {holder.kills} kills</span></li>
              ))}
            </ul>
          ) : (
            <p className="scout-empty">No Operator holders recorded in this sample.</p>
          )}
        </>
      )}
    </section>
  )
}

function Metric({ label, rate }: { label: string; rate: { k: number; n: number; pct: number | null } }) {
  return (
    <div className="scout-metric">
      <span>{label}</span>
      <b>{rate.n ? pctText(rate.pct) : '–'}</b>
      <small>{rate.n ? `${rate.k} of ${rate.n}` : 'No sample'}</small>
    </div>
  )
}