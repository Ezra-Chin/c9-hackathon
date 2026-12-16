// Operator tab: who buys the Op, on which side, how often it gets kills, when, and from where.

import { Heatmap } from './Heatmap'
import { mapName, pctText, type StatsFile, type TeamFile } from './data'
import { href, navigate } from './state'
import { AgentWho, Empty, Minimap, SampleWarn, Stat } from './ui'

export function OperatorTab({ team, stats, query }: { team: TeamFile; stats: StatsFile | null | undefined; query: Record<string, string> }) {
  if (stats === undefined) return <p className="lede">Loading…</p>
  if (stats === null) return <Empty title="No Operator data yet">Run <code>.venv/bin/python pipeline/build_stats.py</code>.</Empty>
  const o = stats.operator
  const id = team.team.id
  const rounds = (o.rounds.attacker ?? 0) + (o.rounds.defender ?? 0)
  if (o.kills === 0 && o.players.length === 0)
    return (
      <Empty title={`${team.team.name} barely uses the Operator`}>
        No Operator kills and no player held an Op in 5+ rounds across {stats.sample.maps} maps ({rounds} rounds).
      </Empty>
    )

  const maps = Object.entries(o.maps).sort((a, b) => b[1].kills - a[1].kills || b[1].op_rounds - a[1].op_rounds)
  const map = query.map && o.maps[query.map] ? query.map : maps[0]?.[0]
  const m = map ? o.maps[map] : undefined
  const maxT = Math.max(1, ...o.timing.map((t) => t.kills))
  const mainOf = (pid: string) => stats.players.find((p) => p.id === pid)?.agents[0]?.agent

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Operator profile · {team.team.name}</div>
          <h1>Who holds the Op, and where it hits</h1>
          <p className="lede">
            {stats.sample.maps} maps, {rounds.toLocaleString()} rounds. An "Op round" = a player held an Operator when the buy phase ended.
          </p>
        </div>
      </div>
      <section className="stats">
        <Stat k="Op kills" v={o.kills} sub={`${o.by_side.defender} on defense · ${o.by_side.attacker} on attack`} tone="accent" />
        <Stat k="First bloods" v={o.first_bloods} sub={o.kills ? `${pctText((100 * o.first_bloods) / o.kills)} of Op kills open the round` : ''} />
        <Stat k="Op on defense" v={pctText(o.op_buy_pct.defender)} sub={`${o.op_rounds.defender} of ${o.rounds.defender ?? 0} defense rounds`} />
        <Stat k="Op on attack" v={pctText(o.op_buy_pct.attacker)} sub={`${o.op_rounds.attacker} of ${o.rounds.attacker ?? 0} attack rounds`} />
        <Stat k="Kills per Op round" v={o.op_rounds.attacker + o.op_rounds.defender ? (o.kills / (o.op_rounds.attacker + o.op_rounds.defender)).toFixed(2) : '–'} sub="Op kills ÷ rounds an Op was held" />
      </section>

      <section className="two-col">
        <div className="card list-card">
          <h2>Op players</h2>
          <div className="sub">Op kills, first bloods and how often they hold it at round start</div>
          {o.players.map((p) => (
            <div key={p.id} className="roster-row">
              <a href={href(id, 'players', [p.id])}>
                <AgentWho agent={mainOf(p.id)} player={p.name} />
              </a>
              <div className="op-nums">
                <span>
                  <b>{p.kills}</b> kills
                </span>
                <span>
                  <b>{p.first_bloods}</b> FB
                </span>
                <span>
                  <b>{pctText(p.op_buy_pct)}</b> Op rounds <span className="dim small">({p.op_rounds}/{p.rounds})</span>
                </span>
                <span className="dim small">
                  DEF {p.by_side.defender} · ATK {p.by_side.attacker}
                </span>
              </div>
            </div>
          ))}
        </div>
        <div className="card list-card">
          <h2>When the Op kills</h2>
          <div className="sub">Seconds after the barriers drop · {o.kills} kills</div>
          {o.timing.map((t) => (
            <div key={t.label} className="side-bar op-time">
              <span className="side-label">{t.label}</span>
              <span className="bar">
                <span className="good" style={{ width: `${(100 * t.kills) / maxT}%` }} />
              </span>
              <span className="side-pct">{t.kills}</span>
              <span className="dim small side-n">{o.kills ? pctText((100 * t.kills) / o.kills) : '–'}</span>
            </div>
          ))}
          {o.kills < 20 && (
            <p className="dim small">
              <SampleWarn>small sample</SampleWarn> fewer than 20 Op kills in total.
            </p>
          )}
        </div>
      </section>

      {m && map && (
        <section className="section">
          <div className="section-head">
            <h2>Where the Op kills come from</h2>
            <select value={map} onChange={(e) => navigate(href(id, 'operator', [], { map: e.target.value }), true)}>
              {maps.map(([k, v]) => (
                <option key={k} value={k}>
                  {mapName(k)} · {v.kills} kills · Op in {pctText(v.op_buy_pct)} of rounds
                </option>
              ))}
            </select>
          </div>
          <section className="body">
            <div className="card map-card">
              <div className="map-head">
                <h2>{mapName(map)}: Op kill positions</h2>
                <span>
                  {m.kills} kills · {m.op_rounds} Op rounds of {m.rounds}
                  {m.kills < 10 && <SampleWarn>few kills</SampleWarn>}
                </span>
              </div>
              <Minimap map={map}>
                <Heatmap bins={m.heatmap.bins} cells={m.heatmap.cells} />
              </Minimap>
              <div className="map-legend">
                <span>
                  Fewer<span className="ramp" />More kills · position = where the Op player stood
                </span>
              </div>
            </div>
            <div className="side-col">
              <div className="card spots">
                <h3>Top Op spots</h3>
                <div className="sub">Nearest callout · share of Op kills on this map · how many were first bloods</div>
                {m.spots.length === 0 && <div className="dim small">No Op kills on this map.</div>}
                {m.spots.map((z, i) => (
                  <div key={z.zone} className="spot-row">
                    <div className="rank">{String(i + 1).padStart(2, '0')}</div>
                    <div>
                      <div className="name">{z.zone}</div>
                      <div className="toward">
                        {z.count} kills · {z.won} first bloods
                      </div>
                    </div>
                    <div className="pct">
                      {pctText(z.pct)}
                      <span className="cnt">{z.count} kills</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </section>
      )}
      <p className="footnote">
        <b>How this is counted:</b> Op kills = kills where GRID's weapon is the Operator. Op rounds come from every player's inventory at the end of the
        buy phase (there are no "bought" events), so a picked-up or dropped Op counts for whoever held it then. Positions are where the killer stood.
      </p>
    </>
  )
}
