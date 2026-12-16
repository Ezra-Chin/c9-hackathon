// Overview tab: map pool (win %, attack/defense round win %, usual comps), roster, recent results.

import {
  MAPS,
  agentName,
  mapName,
  pctText,
  shortDate,
  type MapPoolEntry,
  type SideStat,
  type TeamFile,
} from './data'
import { href } from './state'
import { AgentIcon, RoleLegend, SampleWarn } from './ui'

const SMALL_SAMPLE_MAPS = 3 // fewer maps than this on a map = flag it

export function Overview({ team }: { team: TeamFile }) {
  return (
    <>
      <section className="section">
        <div className="section-head">
          <h2>Map pool</h2>
          <span className="dim">
            Sorted by maps played · round win % counts every round on that side · <RoleLegend />
          </span>
        </div>
        <div className="pool-grid">
          {team.map_pool.map((m) => (
            <a key={m.map} href={href(team.team.id, 'maps', [m.map])} className="card-link">
              <MapCard m={m} />
            </a>
          ))}
        </div>
      </section>

      <section className="two-col">
        <div className="card list-card">
          <h2>Roster</h2>
          <div className="sub">Main agent (player), current five first · maps played on each agent</div>
          {team.roster.map((p) => (
            <div key={p.id} className={p.current ? 'roster-row' : 'roster-row past'}>
              <div className="roster-who">
                {p.agents[0] && <AgentIcon agent={p.agents[0].agent} size={30} />}
                <div>
                  <div className="name">
                    {p.agents[0] ? agentName(p.agents[0].agent) : p.name}
                    {p.agents[0] && <span className="who-player"> ({p.name})</span>}
                    {!p.current && <span className="tag">not in last map</span>}
                  </div>
                  <div className="dim small">
                    {p.maps} maps · last seen {shortDate(p.last_seen)}
                  </div>
                </div>
              </div>
              <div className="agent-row">
                {p.agents.map((a) => (
                  <span key={a.agent} className="agent-count" title={`${agentName(a.agent)}: ${a.maps} maps`}>
                    <AgentIcon agent={a.agent} size={26} />
                    {a.maps}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="card list-card">
          <h2>Recent results</h2>
          <div className="sub">
            Last {team.recent.length} matches in the data (only validated maps are counted) ·{' '}
            <a href={href(team.team.id, 'matches')}>all {team.history.length} matches →</a>
          </div>
          {team.recent.map((s) => {
            const won = s.maps_won > s.maps_lost
            const draw = s.maps_won === s.maps_lost
            return (
              <a key={s.series_id} className="result-row link-row" href={href(team.team.id, 'matches', [s.series_id, s.maps[0]?.game ?? 1])}>
                <span className={draw ? 'wl draw' : won ? 'wl win' : 'wl loss'}>{draw ? 'D' : won ? 'W' : 'L'}</span>
                <div>
                  <div className="name">
                    vs {s.opponent.name}{' '}
                    <span className="score">
                      {s.maps_won}–{s.maps_lost}
                    </span>
                  </div>
                  <div className="dim small">
                    {shortDate(s.date)} · {s.event}
                  </div>
                </div>
                <div className="result-maps">
                  {s.maps.map((m, i) => (
                    <span key={i} className={m.won ? 'map-score win' : 'map-score loss'}>
                      {mapName(m.map)} {m.score}-{m.opp_score}
                    </span>
                  ))}
                </div>
              </a>
            )
          })}
        </div>
      </section>

      <p className="footnote">
        <b>Where these numbers come from:</b> {team.sample.maps} validated maps from GRID's official match data. A map
        only counts if it has both teams, the map name, a winner and sides for every round, all ten players with their
        agents, kill events and the buy-phase snapshot; restarted or broken maps are skipped. Map art: valorant-api.com.
      </p>
    </>
  )
}

export function MapCard({ m }: { m: MapPoolEntry }) {
  const ref = MAPS[m.map]
  const small = m.played < SMALL_SAMPLE_MAPS
  return (
    <div className="card map-pool-card">
      <div className="map-banner" style={ref ? { backgroundImage: `url(${ref.thumb})` } : undefined}>
        <span className="map-title">{mapName(m.map)}</span>
        <span className="map-record">
          {m.played} {m.played === 1 ? 'map' : 'maps'} · {m.won}-{m.lost}
        </span>
      </div>
      <div className="map-body">
        <div className="win-line">
          <span className={winClass(m.win_pct)}>{pctText(m.win_pct)}</span>
          <span className="dim">map win rate</span>
          {small && <SampleWarn>small sample</SampleWarn>}
        </div>
        <SideBar label="ATK" s={m.attack} />
        <SideBar label="DEF" s={m.defense} />
        <div className="comps">
          <div className="filter-label">USUAL COMPS</div>
          {m.comps.map((c, i) => (
            <div key={i} className="comp-row">
              <span className="agent-row">
                {c.agents.map((a, j) => (
                  <AgentIcon key={j} agent={a} size={24} />
                ))}
              </span>
              <span className="dim small">
                {c.count} of {m.played} · {c.won}W
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function SideBar({ label, s }: { label: string; s: SideStat }) {
  return (
    <div className="side-bar">
      <span className="side-label">{label}</span>
      <span className="bar">
        <span style={{ width: `${s.pct ?? 0}%` }} className={(s.pct ?? 0) >= 50 ? 'good' : 'bad'} />
        <i className="half" />
      </span>
      <span className="side-pct">{pctText(s.pct)}</span>
      <span className="dim small side-n">
        {s.won}/{s.played} rds
      </span>
    </div>
  )
}

const winClass = (p: number | null) => (p == null ? 'win-pct' : p >= 50 ? 'win-pct good' : 'win-pct bad')
