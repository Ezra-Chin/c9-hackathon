// Players tab: per player (agent first, player muted), maps / agents / K-D-A / ADR / ACS / first kills and
// deaths / Operator. Numbers come from /api/stats/{team} (pipeline/queries/stats.py).

import { agentName, mapName, pctText, type PlayerStats, type StatsFile, type TeamFile } from '../../lib/data'
import { href } from '../../lib/state'
import { usePatch } from '../../lib/patchContext'
import { AgentIcon, AgentWho, Empty, SampleWarn, Stat } from '../../components/ui'

const SMALL_MAPS = 3

export function PlayersTab({ team, stats, playerId }: { team: TeamFile; stats: StatsFile | null | undefined; playerId?: string }) {
  if (stats === undefined) return <p className="lede">Loading player stats…</p>
  if (stats === null) return <Empty title="No player stats">The local API didn't send this team's stats. Is Recon running (<code>make dev</code>)?</Empty>
  if (playerId) {
    const p = stats.players.find((x) => x.id === playerId)
    return p ? <PlayerPage team={team} stats={stats} p={p} /> : <Empty title="That player isn't in this team's data" />
  }
  const id = team.team.id
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>Players</h2>
          <div className="dim small">
            <PatchNote />
            {stats.players.length} players over {stats.sample.maps} maps ({stats.sample.rounds.toLocaleString()} rounds) · current five first · click a
            player for the per-map breakdown
          </div>
        </div>
      </div>
      <div className="card ptable-wrap">
        <table className="ptable">
          <thead>
            <tr>
              <th className="l">Main agent (player)</th>
              <th>Maps</th>
              <th>Rounds</th>
              <th className="l">Agents (maps)</th>
              <th title="kills / deaths / assists">K / D / A</th>
              <th title="kills per round">KPR</th>
              <th title="average damage per round">ADR</th>
              <th title="average combat score, our estimate (see footnote)">ACS≈</th>
              <th title="first kills of the round">FK</th>
              <th title="first deaths of the round">FD</th>
              <th>FK−FD</th>
              <th title="kills with the Operator">Op K</th>
              <th title="rounds holding an Operator when the buy phase ended">Op buy</th>
            </tr>
          </thead>
          <tbody>
            {stats.players.map((p) => (
              <tr key={p.id} className={p.current ? '' : 'past'} onClick={() => (location.hash = href(id, 'players', [p.id]))}>
                <td className="l">
                  <a href={href(id, 'players', [p.id])}>
                    <AgentWho agent={p.agents[0]?.agent} player={p.name} />
                  </a>
                  {!p.current && <span className="tag">not in last map</span>}
                  {p.maps < SMALL_MAPS && <SampleWarn>{p.maps} map{p.maps === 1 ? '' : 's'}</SampleWarn>}
                </td>
                <td>{p.maps}</td>
                <td>{p.rounds}</td>
                <td className="l">
                  <span className="agent-row">
                    {p.agents.slice(0, 4).map((a) => (
                      <span key={a.agent} className="agent-count" title={`${agentName(a.agent)}: ${a.maps} maps`}>
                        <AgentIcon agent={a.agent} size={22} />
                        {a.maps}
                      </span>
                    ))}
                    {p.agents.length > 4 && <span className="dim small">+{p.agents.length - 4}</span>}
                  </span>
                </td>
                <td className="mono">
                  {p.k} / {p.d} / {p.a}
                </td>
                <td>{p.kpr?.toFixed(2) ?? '–'}</td>
                <td>{p.adr?.toFixed(0) ?? '–'}</td>
                <td>{p.acs ?? '–'}</td>
                <td>{p.fk}</td>
                <td>{p.fd}</td>
                <td className={p.fk_fd > 0 ? 'pos' : p.fk_fd < 0 ? 'neg' : ''}>{p.fk_fd > 0 ? `+${p.fk_fd}` : p.fk_fd}</td>
                <td>{p.op_kills}</td>
                <td>{p.op_rounds ? pctText(p.op_buy_pct) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Notes stats={stats} />
    </section>
  )
}

function PlayerPage({ team, stats, p }: { team: TeamFile; stats: StatsFile; p: PlayerStats }) {
  const main = p.agents[0]?.agent
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Player · {team.team.name}</div>
          <h1 className="player-h1">
            {main && <AgentIcon agent={main} size={44} />}
            <span>
              {main ? agentName(main) : p.name} {main && <span className="who-player">({p.name})</span>}
            </span>
          </h1>
          <p className="lede">
            {p.maps} maps, {p.rounds} rounds · {p.current ? 'played the most recent map' : 'not in the most recent map'}
            {p.maps < SMALL_MAPS && <SampleWarn>small sample</SampleWarn>}
          </p>
        </div>
      </div>
      <section className="stats">
        <Stat k="K / D / A" v={`${p.k}/${p.d}/${p.a}`} sub={`K/D ${p.kd ?? '–'} · ${p.kpr ?? '–'} kills per round`} />
        <Stat k="ADR" v={p.adr?.toFixed(0) ?? '–'} sub={`damage per round · ACS≈ ${p.acs ?? '–'}`} />
        <Stat k="First kills" v={p.fk} sub={`${p.fd} first deaths · ${p.fk_fd >= 0 ? '+' : ''}${p.fk_fd} net`} tone={p.fk_fd >= 0 ? 'accent' : 'warm'} />
        <Stat k="Operator kills" v={p.op_kills} sub={p.op_rounds ? `held the Op in ${p.op_rounds} of ${p.rounds} rounds (${pctText(p.op_buy_pct)})` : 'never held an Op at round start'} />
        <Stat k="Agents" v={p.agents.length} sub={p.agents.map((a) => `${agentName(a.agent)} ${a.maps}`).join(' · ')} />
      </section>

      <section className="section">
        <div className="section-head">
          <h2>By map</h2>
          <span className="dim">per-round numbers · maps with fewer than {SMALL_MAPS} games are flagged</span>
        </div>
        <div className="card ptable-wrap">
          <table className="ptable">
            <thead>
              <tr>
                <th className="l">Map</th>
                <th>Maps</th>
                <th>Rounds</th>
                <th className="l">Agents</th>
                <th>K / D / A</th>
                <th>KPR</th>
                <th>DPR</th>
                <th>APR</th>
                <th>ADR</th>
                <th>FK</th>
                <th>FD</th>
              </tr>
            </thead>
            <tbody>
              {p.by_map.map((b) => (
                <tr key={b.map} onClick={() => (location.hash = href(team.team.id, 'maps', [b.map]))}>
                  <td className="l">
                    <a href={href(team.team.id, 'maps', [b.map])}>{mapName(b.map)}</a>
                    {b.maps < SMALL_MAPS && <SampleWarn>small</SampleWarn>}
                  </td>
                  <td>{b.maps}</td>
                  <td>{b.rounds}</td>
                  <td className="l">
                    <span className="agent-row">
                      {b.agents.map((a) => (
                        <span key={a.agent} className="agent-count" title={`${agentName(a.agent)}: ${a.maps} maps`}>
                          <AgentIcon agent={a.agent} size={22} />
                          {a.maps}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="mono">
                    {b.k} / {b.d} / {b.a}
                  </td>
                  <td>{b.kpr?.toFixed(2) ?? '–'}</td>
                  <td>{b.dpr?.toFixed(2) ?? '–'}</td>
                  <td>{b.apr?.toFixed(2) ?? '–'}</td>
                  <td>{b.adr?.toFixed(0) ?? '–'}</td>
                  <td>{b.fk}</td>
                  <td>{b.fd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Notes stats={stats} />
      </section>
    </>
  )
}

function Notes({ stats }: { stats: StatsFile }) {
  return (
    <p className="footnote">
      <b>Where these come from:</b> every kill, assist and damage event in {stats.sample.maps_with_events} validated maps. Checked against GRID's own
      end-of-map scoreboard on 40 random matches: 896 of 911 player-maps match exactly; the rest have 1–2 fewer deaths here (deaths to the spike or
      a fall aren't kill events). First kill / death = the round's first kill. {stats.notes.acs} {stats.notes.op_buy}
    </p>
  )
}

/** "12.x only: " in front of a sample-size line when the patch filter is on. */
function PatchNote() {
  const { note } = usePatch()
  return note ? <b className="patch-note">{note}: </b> : null
}
