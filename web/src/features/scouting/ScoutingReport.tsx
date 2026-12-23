import { useEffect, useState } from 'react'
import { agentName, mapName, pctText, shortDate, type MapPoolEntry, type StatsFile, type TeamFile, type WeaponBlock } from '../../lib/data'
import { loadInsights, loadSpike, type InsightsFile, type SpikeFile } from '../../lib/insights'
import { href } from '../../lib/state'
import { usePatch } from '../../lib/patchContext'
import { fewMaps, rankMaps, sweepText } from '../team/mapRank'
import { keyFindings, SURE } from '../team/keyFindings'
import { leagueText } from '../team/leagueText'
import { topAgent } from '../team/topAgent'
import { num, ofText, plural } from '../../lib/text'
import { AgentIcon, SampleWarn } from '../../components/ui'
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
  const players = stats ? topPlayers(stats.players, team.sample.maps, 5) : []
  const operator = stats?.weapons?.operator
  const holders = stats ? operatorHolders(stats.players) : []
  const playerRounds = stats?.players.reduce((total, player) => total + player.rounds, 0) ?? 0
  const operatorRounds = stats?.players.reduce((total, player) => total + player.op_rounds, 0) ?? 0
  const overallOperatorPct = playerRounds ? (100 * operatorRounds) / playerRounds : null
  const spike = report?.spike ? summarizeSpike(report.spike.maps) : null
  const [printed] = useState(() => shortDate(new Date().toISOString()))

  return (
    <div className="scouting-report">
      <div className="scout-toolbar card">
        <a href={href(team.team.id, 'overview')}>← Back to team</a>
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
              {leagueText(team.team)} · {plural(team.sample.maps, 'map')}, {plural(team.sample.rounds, 'round')} · {team.record.won}-{team.record.lost}
              {note && <> · <b>{note}</b></>} · printed {printed}
            </p>
          </div>
        </header>

        {/* two stacks, each card as tall as its content: a short card (a few maps) no longer leaves a hole inside it */}
        <div className="scout-grid">
          <div className="scout-col">
            <section className="scout-panel">
              <SectionTitle title="Map win rates" />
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
                  <p className="scout-empty">{sweepText(team.record) ?? 'Too few maps to pick a best and weakest'}</p>
                  <MapList pool={team.map_pool} />
                </>
              )}
            </section>
            <OperatorPanel
              stats={stats}
              holders={holders}
              operator={operator}
              overallPct={overallOperatorPct}
              sideRounds={{ attack: team.rounds.attack.played, defense: team.rounds.defense.played }}
            />
          </div>
          <div className="scout-col">
            <section className="scout-panel scout-findings">
              <SectionTitle title="Key findings" detail="vs the league" />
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
                      {finding.stat.conf && <small>{SURE[finding.stat.conf]}</small>}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="scout-empty">Nothing stands out from the league yet.</p>
              )}
            </section>
            <section className="scout-panel">
              <SectionTitle title="Spike, post-plant & retake" />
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
                    {spike!.topSite && <small>{ofText(spike!.topSite.count, spike!.plant.k, 'plant')}</small>}
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="scout-panel scout-players">
            <SectionTitle title="Top players" />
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
                      <td>
                        <Who agent={topAgent(player.agents)} name={player.name} />
                        {!player.current && <small className="scout-past"> · past roster</small>}
                      </td>
                      <td>{player.maps}</td>
                      <td>{num(player.k)} / {num(player.d)} / {num(player.a)}</td>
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

function SectionTitle({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="scout-section-title">
      <h2>{title}</h2>
      {detail && <small>{detail}</small>}
    </div>
  )
}

/** Agent first with its icon, player muted: "Jett (OXY)"; just the name when unknown. */
function Who({ agent, name }: { agent?: string; name: string }) {
  return agent ? (
    <span className="scout-agent">
      <AgentIcon agent={agent} size={18} />
      <span>
        <b>{agentName(agent)}</b> <span className="scout-who">({name})</span>
      </span>
    </span>
  ) : (
    <b>{name}</b>
  )
}

function MapRate({ label, entry, tone }: { label: string; entry: MapPoolEntry; tone: 'good' | 'bad' }) {
  return (
    <div className="scout-map-rate">
      <span>{label}</span>
      <b>{mapName(entry.map)}</b>
      <strong className={tone}>{pctText(entry.win_pct)}</strong>
      <small>{entry.won}-{entry.lost} · {plural(entry.played, 'map')}</small>
    </div>
  )
}

/** Every map they played, most played first: map, record, map win %; maps played under 3 times are tagged (not ranked). */
function MapList({ pool }: { pool: MapPoolEntry[] }) {
  if (!pool.length) return null
  return (
    <ul className="scout-map-list">
      {pool.map((m) => (
        <li key={m.map}>
          <b>
            {mapName(m.map)}
            {fewMaps(m) && <SampleWarn>small sample</SampleWarn>}
          </b>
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
  sideRounds,
}: {
  stats: StatsFile | null | undefined
  holders: ReturnType<typeof operatorHolders>
  operator: WeaponBlock | undefined
  overallPct: number | null
  sideRounds: { attack: number; defense: number }
}) {
  return (
    <section className="scout-panel">
      <SectionTitle title="Operator habits" />
      {stats === undefined ? (
        <p className="scout-empty">Loading Operator statistics…</p>
      ) : stats === null ? (
        <p className="scout-empty">Operator statistics are unavailable from the local API.</p>
      ) : (
        <>
          <div className="scout-op-rates">
            {operator ? (
              <>
                <div><span>Op held on attack</span><b>{pctText(operator.held_pct.attacker)}</b><small>{ofText(operator.held_rounds.attacker, sideRounds.attack, 'round')}</small></div>
                <div><span>Op held on defense</span><b>{pctText(operator.held_pct.defender)}</b><small>{ofText(operator.held_rounds.defender, sideRounds.defense, 'round')}</small></div>
              </>
            ) : (
              <div><span>Op held</span><b>{pctText(overallPct)}</b><small>{plural(stats.players.reduce((n, player) => n + player.op_rounds, 0), 'player round')}</small></div>
            )}
          </div>
          {holders.length ? (
            <ul className="scout-holder-list">
              {holders.map((holder) => (
                <li key={holder.id}><span className="scout-holder"><Who agent={holder.agent} name={holder.name} /></span><span>Op in {ofText(holder.heldRounds, holder.rounds, 'round')} · {plural(holder.kills, 'kill')}</span></li>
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
      <small>{rate.n ? ofText(rate.k, rate.n) : 'None yet'}</small>
    </div>
  )
}