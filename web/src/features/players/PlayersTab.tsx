// Players tab: per player (agent first, player muted), maps / agents / K-D-A / ADR / ACS / first kills and
// deaths / Operator. Numbers come from /api/stats/{team} (pipeline/queries/stats.py).
// The player page adds the profile from /api/player/{team}/{player} (pipeline/queries/player.py): agents, every gun,
// opening duels. Both follow the patch filter.

import { useState } from 'react'
import { agentName, mapName, pctText, weaponName, type PlayerStats, type Side, type StatsFile, type TeamFile } from '../../lib/data'
import { href } from '../../lib/state'
import { usePatch } from '../../lib/patchContext'
import { AgentIcon, AgentWho, Empty, SampleWarn, Stat } from '../../components/ui'
import { GUN_TYPE_LABEL, GUN_TYPE_ORDER, usePlayerProfile, type PlayerProfile, type ProfileGun } from './playerProfile'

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
                <td>{pctText(p.op_buy_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Notes stats={stats} />
    </section>
  )
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)
const tone = (n: number) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '')
const num = (v: number | null | undefined, digits = 0) => (v == null ? '–' : v.toFixed(digits))
const SIDE_LABEL: Record<Side, string> = { attacker: 'Attack', defender: 'Defence' }

function PlayerPage({ team, stats, p }: { team: TeamFile; stats: StatsFile; p: PlayerStats }) {
  const profile = usePlayerProfile(team.team.id, p.id)
  const main = profile?.player?.main_agent ?? p.agents[0]?.agent
  const o = profile?.opening
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            Player · <a href={href(team.team.id, 'overview')}>{team.team.name}</a>
          </div>
          <h1 className="player-h1">
            {main && <AgentIcon agent={main} size={44} />}
            <span>
              {p.name} {main && <span className="who-player">({agentName(main)} main)</span>}
            </span>
          </h1>
          <p className="lede">
            <PatchNote />
            {team.team.name} · {p.maps} maps, {p.rounds} rounds · {p.current ? 'played the most recent map' : 'not in the most recent map'}
            {p.maps < SMALL_MAPS && <SampleWarn>small sample</SampleWarn>}
          </p>
        </div>
      </div>
      <section className="stats">
        <Stat k="K / D / A" v={`${p.k}/${p.d}/${p.a}`} sub={`K/D ${p.kd ?? '–'} · ${p.kpr ?? '–'} kills per round`} />
        <Stat k="ADR" v={p.adr?.toFixed(0) ?? '–'} sub={`damage per round · ACS≈ ${p.acs ?? '–'}`} />
        <Stat
          k="First kills"
          v={p.fk}
          sub={`${p.fd} first deaths · ${signed(p.fk_fd)} net · ${o ? pctText(o.fk_pct) : '–'} of rounds`}
          tone={p.fk_fd >= 0 ? 'accent' : 'warm'}
        />
        <Stat k="Operator kills" v={p.op_kills} sub={p.op_rounds ? `held the Op in ${p.op_rounds} of ${p.rounds} rounds (${pctText(p.op_buy_pct)})` : 'never held an Op at round start'} />
        <Stat k="Agents" v={p.agents.length} sub={p.agents.map((a) => `${agentName(a.agent)} ${a.maps}`).join(' · ')} />
      </section>

      {profile === undefined ? (
        <p className="lede">Loading the player profile…</p>
      ) : profile === null ? (
        <Empty title="No player profile">The local API didn't send this player's profile. Is Recon running (<code>make dev</code>)?</Empty>
      ) : !profile.player ? (
        <Empty title="No maps on the picked patches">This player didn't play on the patches picked next to the team name.</Empty>
      ) : (
        <>
          <AgentsSection profile={profile} />
          <GunsSection teamId={team.team.id} profile={profile} stats={stats} />
          <OpeningSection teamId={team.team.id} profile={profile} />
        </>
      )}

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

function AgentsSection({ profile }: { profile: PlayerProfile }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>Agents</h2>
        <span className="dim">every agent played · agents with fewer than {SMALL_MAPS} maps are flagged</span>
      </div>
      <div className="card ptable-wrap">
        <table className="ptable">
          <thead>
            <tr>
              <th className="l">Agent</th>
              <th>Maps</th>
              <th>Rounds</th>
              <th title="kills / deaths">K / D</th>
              <th>K/D</th>
              <th title="average damage per round">ADR</th>
              <th title="first kills / first deaths of the round">FK / FD</th>
              <th title="maps won / maps played on this agent">Map win</th>
              <th title="rounds won / rounds played on this agent">Round win</th>
            </tr>
          </thead>
          <tbody>
            {profile.agents.map((a) => (
              <tr key={a.agent} className="static">
                <td className="l">
                  <AgentWho agent={a.agent} player={profile.player?.name ?? ''} />
                  {a.maps < SMALL_MAPS && <SampleWarn>small</SampleWarn>}
                </td>
                <td>{a.maps}</td>
                <td>{a.rounds}</td>
                <td className="mono">
                  {a.k} / {a.d}
                </td>
                <td>{num(a.kd, 2)}</td>
                <td>{num(a.adr)}</td>
                <td className="mono">
                  {a.fk} / {a.fd}
                </td>
                <td title={`${a.maps_won} of ${a.maps} maps`}>{pctText(a.map_win_pct)}</td>
                <td title={`${a.rounds_won} of ${a.rounds} rounds`}>{pctText(a.round_win_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function GunsSection({ teamId, profile, stats }: { teamId: string; profile: PlayerProfile; stats: StatsFile }) {
  const [view, setView] = useState<'type' | 'kills'>('type')
  const groups =
    view === 'type'
      ? GUN_TYPE_ORDER.map((t) => ({ type: t, head: profile.types.find((x) => x.type === t), guns: profile.guns.filter((g) => g.type === t) })).filter((g) => g.guns.length)
      : [{ type: null, head: undefined, guns: profile.guns }]
  const onWeaponsTab = (gun: string) => !!stats.weapons?.[gun]
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>Every gun</h2>
          <div className="dim small">
            {profile.player?.k ?? 0} kills over {profile.player?.rounds ?? 0} rounds · held = in their inventory when the buy phase ended
          </div>
        </div>
        <div className="seg">
          <button className={view === 'type' ? 'on' : ''} aria-pressed={view === 'type'} onClick={() => setView('type')}>
            By type
          </button>
          <button className={view === 'kills' ? 'on' : ''} aria-pressed={view === 'kills'} onClick={() => setView('kills')}>
            By kills
          </button>
        </div>
      </div>
      {profile.guns.length === 0 ? (
        <Empty title="No gun data">No kills or buy-phase inventories for this player in the selection.</Empty>
      ) : (
        <div className="card ptable-wrap">
          <table className="ptable">
            <thead>
              <tr>
                <th className="l">Gun</th>
                <th>Kills</th>
                <th title="share of all their kills">% of kills</th>
                <th title="rounds they held it when the buy phase ended (share of their rounds)">Held at buy end</th>
                <th title="kills with it in rounds they held it at buy end, per such round">Kills / held round</th>
                <th title="first kills of the round with it">First kills</th>
                <th className="l" />
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => [
                g.type && (
                  <tr key={`h-${g.type}`} className="static group-row">
                    <td className="l">{g.head?.label ?? GUN_TYPE_LABEL[g.type]}</td>
                    <td>{g.head?.kills ?? '–'}</td>
                    <td>{pctText(g.head?.kills_pct)}</td>
                    <td />
                    <td />
                    <td>{g.head?.fk ?? '–'}</td>
                    <td />
                  </tr>
                ),
                ...g.guns.map((r) => <GunRow key={r.gun} r={r} teamId={teamId} showType={view === 'kills'} onWeaponsTab={onWeaponsTab(r.gun)} />),
              ])}
            </tbody>
          </table>
        </div>
      )}
      <p className="footnote">
        <b>How to read it:</b> {profile.notes?.guns} Abilities and ultimates (e.g. Blade Storm) are under "Abilities &amp; other". Sniper rows link to the
        Weapons tab when that gun has its own page there.
      </p>
    </section>
  )
}

function GunRow({ r, teamId, showType, onWeaponsTab }: { r: ProfileGun; teamId: string; showType: boolean; onWeaponsTab: boolean }) {
  const link = r.type === 'sniper' ? href(teamId, 'weapons', [], onWeaponsTab ? { gun: r.gun === 'operator' ? '' : r.gun } : {}) : null
  return (
    <tr className="static">
      <td className="l">
        <b>{weaponName(r.gun)}</b>
        {showType && <span className="tag">{GUN_TYPE_LABEL[r.type]}</span>}
      </td>
      <td>{r.kills}</td>
      <td>{pctText(r.kills_pct)}</td>
      <td title={r.held_rounds ? `${pctText(r.held_pct)} of their rounds` : undefined}>{r.held_rounds || '–'}</td>
      <td>{num(r.kpr_held, 2)}</td>
      <td>{r.fk}</td>
      <td className="l">{link && <a href={link}>{onWeaponsTab ? 'Weapons tab →' : 'Weapons tab'}</a>}</td>
    </tr>
  )
}

function OpeningSection({ teamId, profile }: { teamId: string; profile: PlayerProfile }) {
  const o = profile.opening
  if (!o) return null
  const sides: Side[] = ['attacker', 'defender']
  return (
    <section className="section">
      <div className="section-head">
        <h2>How they open rounds</h2>
        <span className="dim">first kill / first death = the round's first kill</span>
      </div>
      <section className="stats four">
        <Stat k="First kills" v={o.fk} sub={`${pctText(o.fk_pct)} of ${o.rounds} rounds`} tone="accent" />
        <Stat k="First deaths" v={o.fd} sub={`${pctText(o.fd_pct)} of ${o.rounds} rounds`} tone="warm" />
        <Stat k="Net (FK − FD)" v={signed(o.net)} sub={o.net > 0 ? 'wins more openings than they lose' : o.net < 0 ? 'loses more openings than they win' : 'even'} tone={o.net >= 0 ? 'accent' : 'warm'} />
        <Stat
          k="First-kill guns"
          v={o.guns[0] ? weaponName(o.guns[0].gun) : '–'}
          sub={o.guns.length ? o.guns.slice(0, 4).map((g) => `${weaponName(g.gun)} ${g.fk}`).join(' · ') : 'no first kills'}
        />
      </section>

      <div className="card ptable-wrap" style={{ marginTop: 16 }}>
        <table className="ptable">
          <thead>
            <tr>
              <th className="l">Side</th>
              <th>Rounds</th>
              <th>FK</th>
              <th>FD</th>
              <th>Net</th>
              <th title="first kills per round on this side">FK %</th>
              <th title="first deaths per round on this side">FD %</th>
              <th title="the team won the round after this player got the first kill">Won after FK</th>
              <th title="the team still won the round after this player died first">Won after FD</th>
            </tr>
          </thead>
          <tbody>
            {sides.map((s) => {
              const x = o.by_side[s]
              return (
                <tr key={s} className="static">
                  <td className="l">{SIDE_LABEL[s]}</td>
                  <td>{x?.rounds ?? '–'}</td>
                  <td>{x?.fk ?? '–'}</td>
                  <td>{x?.fd ?? '–'}</td>
                  <td className={x ? tone(x.net) : ''}>{x ? signed(x.net) : '–'}</td>
                  <td>{pctText(x?.fk_pct)}</td>
                  <td>{pctText(x?.fd_pct)}</td>
                  <td>{pctText(x?.won_after_fk_pct)}</td>
                  <td>{pctText(x?.won_after_fd_pct)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="card ptable-wrap" style={{ marginTop: 16 }}>
        <table className="ptable">
          <thead>
            <tr>
              <th className="l">First kills with</th>
              <th>First kills</th>
              <th title="share of their first kills">Share</th>
            </tr>
          </thead>
          <tbody>
            {o.guns.length === 0 ? (
              <tr className="static">
                <td className="l dim" colSpan={3}>
                  No first kills in the selection
                </td>
              </tr>
            ) : (
              o.guns.map((g) => (
                <tr key={g.gun} className="static">
                  <td className="l">
                    <b>{weaponName(g.gun)}</b> <span className="tag">{GUN_TYPE_LABEL[g.type]}</span>
                  </td>
                  <td>{g.fk}</td>
                  <td>{pctText(g.pct)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card ptable-wrap" style={{ marginTop: 16 }}>
        <table className="ptable">
          <thead>
            <tr>
              <th className="l">Map</th>
              <th>Maps</th>
              <th>Rounds</th>
              <th>FK</th>
              <th>FD</th>
              <th>Net</th>
              <th title="first kills per round on this map">FK %</th>
              <th title="first deaths per round on this map">FD %</th>
            </tr>
          </thead>
          <tbody>
            {o.by_map.map((b) => (
              <tr key={b.map} onClick={() => (location.hash = href(teamId, 'maps', [b.map]))}>
                <td className="l">
                  <a href={href(teamId, 'maps', [b.map])}>{mapName(b.map)}</a>
                  {b.maps < SMALL_MAPS && <SampleWarn>small</SampleWarn>}
                </td>
                <td>{b.maps}</td>
                <td>{b.rounds}</td>
                <td>{b.fk}</td>
                <td>{b.fd}</td>
                <td className={tone(b.net)}>{signed(b.net)}</td>
                <td>{pctText(b.fk_pct)}</td>
                <td>{pctText(b.fd_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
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
