// Overview tab: a compact map pool (one row per map, linking to its map page; the Maps tab has the full cards), roster,
// recent results.

import { MAPS, agentName, mapName, pctText, shortDate, type MapPoolEntry, type TeamFile } from '../../lib/data'
import { href } from '../../lib/state'
import { eventParts, plural } from '../../lib/text'
import { patchesText } from '../../lib/patch'
import { AgentIcon, Facts, SampleWarn } from '../../components/ui'
import { fewMaps } from './mapRank'
import { topAgent } from './topAgent'

const ROSTER_AGENTS = 3 // icons per roster row; the rest go in a +N chip
const RECENT = 5 // recent results next to the roster (about the roster's height); the Matches tab has the rest

export function Overview({ team }: { team: TeamFile }) {
  const recent = team.recent.slice(0, RECENT)
  const main = (p: TeamFile['roster'][number]) => topAgent(p.agents) // "Breach (mitch)": most-played agent first
  // maps / last seen only where a player differs from the core (subs, ex-players): the full-time five say nothing
  const coreMaps = Math.max(0, ...team.roster.map((p) => p.maps))
  const seen = (p: TeamFile['roster'][number]) =>
    [
      p.maps !== coreMaps && plural(p.maps, 'map'),
      shortDate(p.last_seen) !== shortDate(team.sample.last) && `last seen ${shortDate(p.last_seen)}`,
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <>
      <section className="section">
        <div className="section-head">
          <h2>Map pool</h2>
          <a href={href(team.team.id, 'maps')}>All maps →</a>
        </div>
        <div className="card pool-rows">
          <div className="pool-row pool-row-head">
            <span>Map</span>
            <span>Played</span>
            <span>Record</span>
            <span>Map win %</span>
            <span title="Attack rounds won">Attack</span>
            <span title="Defense rounds won">Defense</span>
          </div>
          {team.map_pool.map((m) => (
            <a key={m.map} href={href(team.team.id, 'maps', [m.map])} className="pool-row">
              <span className="pool-map">
                <i style={MAPS[m.map] ? { backgroundImage: `url(${MAPS[m.map].thumb})` } : undefined} />
                <b>{mapName(m.map)}</b>
                {fewMaps(m) && <SampleWarn>small sample</SampleWarn>}
              </span>
              <span>{plural(m.played, 'map')}</span>
              <span>
                {m.won}-{m.lost}
              </span>
              <span className="pool-win">
                <span className="bar">
                  <span style={{ width: `${m.win_pct ?? 0}%` }} className={winTone(m)} />
                </span>
                <b className={winTone(m)}>{pctText(m.win_pct)}</b>
              </span>
              <span>{pctText(m.attack.pct)}</span>
              <span>{pctText(m.defense.pct)}</span>
            </a>
          ))}
        </div>
      </section>

      <section className="two-col ov-people">
        <div className="card list-card">
          <h2>Roster</h2>
          {team.roster.map((p) => (
            <div key={p.id} className={p.current ? 'roster-row' : 'roster-row past'}>
              <div className="roster-who">
                {main(p) && <AgentIcon agent={main(p)!} size={30} />}
                <div>
                  <div className="name">
                    {main(p) ? agentName(main(p)!) : p.name}
                    {main(p) && <span className="who-player"> ({p.name})</span>}
                    {!p.current && <span className="tag">not in last map</span>}
                  </div>
                  {seen(p) && <div className="dim small roster-seen">{seen(p)}</div>}
                </div>
              </div>
              <div className="agent-row roster-agents">
                {p.agents.slice(0, ROSTER_AGENTS).map((a) => (
                  <span key={a.agent} className="agent-count" title={`${agentName(a.agent)}: ${plural(a.maps, 'map')}`}>
                    <AgentIcon agent={a.agent} size={26} />
                    {a.maps}
                  </span>
                ))}
                {p.agents.length > ROSTER_AGENTS && (
                  <span className="agent-count roster-more" title={p.agents.slice(ROSTER_AGENTS).map((a) => `${agentName(a.agent)}: ${plural(a.maps, 'map')}`).join('\n')}>
                    +{p.agents.length - ROSTER_AGENTS}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="card list-card">
          <h2>Recent results</h2>
          <div className="sub">
            {team.history.length > recent.length ? (
              <>
                Last {plural(recent.length, 'match')} ·{' '}
                <a href={href(team.team.id, 'matches')}>all {plural(team.history.length, 'match')} →</a>
              </>
            ) : (
              <a href={href(team.team.id, 'matches')}>{plural(team.history.length, 'match')} →</a>
            )}
          </div>
          {recent.map((s) => {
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
                  {/* two fixed lines (date · patch, then the event) so every row wraps the same */}
                  <Facts className="dim small" items={[shortDate(s.date), `patch ${patchesText(s.maps.map((m) => m.patch))}`]} />
                  <Facts className="dim small" items={eventParts(s.event)} />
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
    </>
  )
}

/** Win % color: good from 50% (maps played under 3 times carry a small-sample tag instead of a grey bar). */
const winTone = (m: MapPoolEntry) => (m.win_pct == null ? 'few' : m.win_pct >= 50 ? 'good' : 'bad')
