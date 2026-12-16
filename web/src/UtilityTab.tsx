// Utility tab: where a team's sentinel / controller stands when they use each ability, on the minimap.
// Filters (map, agent, side, ability) are driven by public-data/utility/{team}/index.json.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  AGENTS,
  MAPS,
  abilityName,
  agentName,
  loadLocalPoints,
  loadUtility,
  mapName,
  monthYear,
  loadUtilityIndex,
  type LocalPoints,
  type Side,
  type UtilityEntry,
  type UtilityFile,
} from './data'
import { Heatmap } from './Heatmap'
import { AgentIcon, SampleWarn, Stat } from './ui'

const SIDES: { id: Side; label: string }[] = [
  { id: 'defender', label: 'Defense' },
  { id: 'attacker', label: 'Attack' },
]
const MIN_ABILITY_CASTS = 5 // hide abilities with almost no casts (usually ultimates) unless that's all there is
const LOW_SAMPLE_ROUNDS = 5 // fewer rounds than this on a side = warn the coach

const roleRank = (agent: string) => (AGENTS[agent]?.role === 'Sentinel' ? 0 : 1)
const regionName = (r: string) => (['A', 'B', 'C'].includes(r) ? `${r} site area` : r)

export function UtilityTab({ teamId, teamName, initialMap, initialAgent }: { teamId: string; teamName: string; initialMap?: string; initialAgent?: string }) {
  const [entries, setEntries] = useState<UtilityEntry[] | undefined>(undefined)
  useEffect(() => {
    loadUtilityIndex(teamId).then(setEntries)
  }, [teamId])
  return entries ? <UtilityPicker teamId={teamId} teamName={teamName} entries={entries} initialMap={initialMap} initialAgent={initialAgent} /> : null
}

/** Map + agent dropdowns (options = what the utility index says exists), then the view. */
function UtilityPicker({ teamId, teamName, entries, initialMap, initialAgent }: { teamId: string; teamName: string; entries: UtilityEntry[]; initialMap?: string; initialAgent?: string }) {
  const maps = useMemo(() => {
    // one option per map, most-played first
    const best = new Map<string, number>()
    for (const e of entries) best.set(e.map, Math.max(best.get(e.map) ?? 0, e.maps))
    return [...best.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m)
  }, [entries])

  // a link from another page (match utility, map page) can preselect map and/or agent
  const [map, setMap] = useState(() => {
    if (initialMap && maps.includes(initialMap)) return initialMap
    if (initialAgent) return [...entries].filter((e) => e.agent === initialAgent).sort((a, b) => b.maps - a.maps)[0]?.map ?? maps[0] ?? ''
    return maps[0] ?? ''
  })
  // sentinels first (their setups are where they stand), then controllers; most-played first
  const agentsOnMap = entries
    .filter((e) => e.map === map)
    .sort((a, b) => roleRank(a.agent) - roleRank(b.agent) || b.maps - a.maps || b.casts - a.casts)
  const [agent, setAgent] = useState(initialAgent && agentsOnMap.some((e) => e.agent === initialAgent) ? initialAgent : (agentsOnMap[0]?.agent ?? ''))
  // if the chosen agent wasn't played on this map, fall back to the most-played one
  const entry = agentsOnMap.find((e) => e.agent === agent) ?? agentsOnMap[0]
  const [missed] = useState(() =>
    (initialMap && !maps.includes(initialMap)) || (initialAgent && !entries.some((e) => e.agent === initialAgent && (!initialMap || e.map === initialMap)))
      ? `No utility file for ${initialAgent ? agentName(initialAgent) : ''}${initialAgent && initialMap ? ' on ' : ''}${initialMap ? mapName(initialMap) : ''}. The Utility tab covers sentinels and controllers in games with ability data, so this shows the closest match.`
      : null,
  )

  if (entries.length === 0) {
    return (
      <div className="card empty">
        <h3>No utility data yet for {teamName}</h3>
        <p>
          Utility maps need ability positions from GRID's ability supplement, and a sentinel or controller in the
          lineup. Run <code>pipeline/build_utility.py --batch --teams {teamId}</code> to build them.
        </p>
      </div>
    )
  }

  const selectors = (
    <>
      <div>
          <div className="filter-label">MAP</div>
          <select value={map} onChange={(e) => setMap(e.target.value)}>
            {maps.map((m) => (
              <option key={m} value={m}>
                {mapName(m)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="filter-label">AGENT</div>
          <select value={entry?.agent ?? ''} onChange={(e) => setAgent(e.target.value)}>
            {agentsOnMap.map((e) => (
              <option key={e.agent} value={e.agent}>
                {agentName(e.agent)} · {e.maps} {e.maps === 1 ? 'map' : 'maps'} ({e.players.join(', ')})
              </option>
            ))}
          </select>
        </div>
    </>
  )
  return entry ? (
    <>
      {missed && <div className="low-sample mild">{missed}</div>}
      <UtilityView key={`${teamId}/${entry.file}`} teamId={teamId} file={entry.file} selectors={selectors} />
    </>
  ) : null
}

/** Everything below the map + agent dropdowns, for one utility file. */
function UtilityView({ teamId, file, selectors }: { teamId: string; file: string; selectors: ReactNode }) {
  const [data, setData] = useState<UtilityFile | null | undefined>(undefined)
  // Raw points only exist locally (they come from licensed data and are git-ignored).
  const [local, setLocal] = useState<LocalPoints | null | undefined>(undefined)
  const [view, setView] = useState<'dots' | 'heatmap'>('dots')
  const [side, setSide] = useState<Side>('defender')
  const [ability, setAbility] = useState('')
  const [hoverSpot, setHoverSpot] = useState<number | null>(null)

  useEffect(() => {
    loadUtility(teamId, file).then(setData)
    loadLocalPoints(teamId, file).then((p) => {
      setLocal(p)
      if (!p) setView('heatmap')
    })
  }, [teamId, file])

  const abilities = useMemo(() => {
    if (!data) return []
    const total = (a: string) => Object.values(data.abilities[a]).reduce((n, s) => n + (s?.casts ?? 0), 0)
    const all = Object.keys(data.abilities).sort((a, b) => total(b) - total(a))
    const shown = all.filter((a) => total(a) >= MIN_ABILITY_CASTS)
    return shown.length ? shown : all
  }, [data])
  const current = abilities.includes(ability) ? ability : abilities[0]

  if (data === undefined) return <section className="card filters util-filters">{selectors}</section>
  if (data === null) return <p className="lede">Couldn't load this utility file.</p>

  const mapRef = MAPS[data.map.name.toLowerCase()]
  const s = current ? data.abilities[current]?.[side] : undefined
  const points = local?.points[current]?.[side] ?? []
  // agent first, player second: "Cypher (sarie)"
  const playerName = data.players[0]?.name
  const agentLabel = agentName(data.agent)
  const player = playerName ? `${agentLabel} (${playerName})` : agentLabel
  const who = (
    <>
      {agentLabel}
      {playerName && <span className="who-player"> ({playerName})</span>}
    </>
  )
  // the pipeline writes the read as "On defense, sarie uses…"; lead with the agent instead
  const read = (text: string) => {
    if (!playerName) return text
    const i = text.indexOf(playerName)
    return i < 0 ? text : (
      <>
        {text.slice(0, i)}
        {who}
        {text.slice(i + playerName.length)}
      </>
    )
  }
  const aName = abilityName(data.agent, current ?? '')
  const sideWord = side === 'defender' ? 'defense' : 'attack'
  const sideRounds = data.sample.rounds[side] ?? 0
  const topRegion = s?.regions[0]
  const headline = !s || !topRegion
    ? ''
    : topRegion.pct >= 60
      ? <>{who} lives in the {regionName(topRegion.region)}</>
      : <>{who} splits between {s.regions.slice(0, 2).map((r) => regionName(r.region)).join(' and ')}</>

  return (
    <>
      <section className="card filters util-filters">
      {selectors}
      <div>
        <div className="filter-label">SIDE</div>
        <div className="seg">
          {SIDES.map((o) => (
            <button key={o.id} className={side === o.id ? 'on' : ''} onClick={() => setSide(o.id)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="filter-label">VIEW</div>
        <div className="seg">
          <button className={view === 'dots' ? 'on' : ''} disabled={!local} onClick={() => setView('dots')}>
            Dots
          </button>
          <button className={view === 'heatmap' ? 'on' : ''} onClick={() => setView('heatmap')}>
            Heatmap
          </button>
        </div>
      </div>
      <div className="span-all">
        <div className="filter-label">ABILITY</div>
        <div className="seg">
          {abilities.map((a) => (
            <button key={a} className={current === a ? 'on' : ''} onClick={() => setAbility(a)}>
              {abilityName(data.agent, a)}
            </button>
          ))}
        </div>
      </div>
      </section>

      <div className="util-body">
        {(sideRounds < LOW_SAMPLE_ROUNDS || (s && s.casts < LOW_SAMPLE_ROUNDS)) && (
          <div className="low-sample">
            Low sample: only {sideRounds} {sideWord} rounds{s ? ` and ${s.casts} casts` : ''} on this map. Treat it as
            a hint, not a habit.
          </div>
        )}
        {data.sample.maps < 3 && sideRounds >= LOW_SAMPLE_ROUNDS && (
          <div className="low-sample mild">
            Based on {data.sample.maps} {data.sample.maps === 1 ? 'map' : 'maps'} only.
          </div>
        )}

        {s ? (
          <>
            <section className="stats">
              <Stat k="Maps" v={data.sample.maps} sub={`${data.sample.series} matches · ${monthYear(data.sample.first)}–${monthYear(data.sample.last)}`} />
              <Stat k={`Rounds on ${sideWord}`} v={s.rounds} sub={`used in ${s.rounds_with_cast} of them`} />
              <Stat k={`${aName} casts`} v={s.casts} sub="casts with a position" />
              <Stat k="Per round" v={s.per_round.toFixed(1)} sub={`casts per ${sideWord} round`} />
              <Stat k="Setup" v={`${Math.round(s.setup_pct)}%`} sub={`${Math.round(s.buy_phase_pct)}% in buy phase`} />
            </section>

            <section className="body">
              <div className="card map-card">
                <div className="map-head">
                  <h2>
                    <AgentIcon agent={data.agent} size={26} /> {who} · {data.map.name}, {sideWord}, {aName}
                  </h2>
                  <span>
                    {view === 'dots' ? `${points.length} casts shown` : `${s.casts} casts, binned`}
                  </span>
                </div>
                <div className="minimap">
                  {mapRef && <img className="base" src={mapRef.minimap} alt={`${data.map.name} minimap`} />}
                  {view === 'heatmap' && <Heatmap bins={s.heatmap.bins} cells={s.heatmap.cells} />}
                  {mapRef?.callouts.map((c) => (
                    <div key={c.name} className="callout" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}>
                      {c.name.toUpperCase()}
                    </div>
                  ))}
                  {view === 'dots' &&
                    points.map(([x, y, buy], i) => (
                      <div
                        key={i}
                        className={buy ? 'dot' : 'dot mid'}
                        style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
                      />
                    ))}
                  {s.spots.slice(0, 5).map((sp, i) => (
                    <SpotMarker key={i} n={i + 1} x={sp.x} y={sp.y} pct={sp.pct} hl={hoverSpot === i} />
                  ))}
                </div>
                <div className="map-legend">
                  {view === 'dots' ? (
                    <>
                      <span><i style={{ background: 'var(--accent)' }} />Used in buy phase</span>
                      <span><i style={{ background: 'var(--warm)' }} />After the round started</span>
                    </>
                  ) : (
                    <span>Fewer<span className="ramp" />More casts</span>
                  )}
                  <span>① – ⑤ top spots (ring size = share)</span>
                </div>
                {local === null && (
                  <div className="notice">
                    Dots view needs the local cast file (run the pipeline on a machine with the GRID data). Showing the
                    heatmap, which is built from aggregated counts.
                  </div>
                )}
              </div>

              <div className="side-col">
                <div className="card read">
                  <div className="eyebrow">The read</div>
                  <h3>{headline}</h3>
                  <p>{read(s.read)}</p>
                  <div className="mini">
                    <div>
                      <div className="filter-label">ON {topRegion?.region.toUpperCase()}</div>
                      <div className="big">{Math.round(topRegion?.pct ?? 0)}%</div>
                    </div>
                    <div>
                      <div className="filter-label">ROUNDS</div>
                      <div className="big">{s.rounds}</div>
                    </div>
                  </div>
                </div>

                <div className="card spots">
                  <h3>Top spots</h3>
                  <div className="sub">
                    Casts grouped within ~{data.settings.cluster_radius_m} m, named after the nearest callout
                  </div>
                  {s.spots.map((sp, i) => (
                    <div
                      key={i}
                      className="spot-row"
                      onMouseEnter={() => setHoverSpot(i)}
                      onMouseLeave={() => setHoverSpot(null)}
                    >
                      <div className="rank">{String(i + 1).padStart(2, '0')}</div>
                      <div>
                        <div className="name">{sp.label}</div>
                        <div className="toward">toward {sp.toward} · {sp.rounds} rounds</div>
                        <div className="bar"><span style={{ width: `${(sp.pct / s.spots[0].pct) * 100}%` }} /></div>
                      </div>
                      <div className="pct">
                        {Math.round(sp.pct)}%<span className="cnt">{sp.count} casts</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </>
        ) : (
          <div className="card empty">
            <h3>No {aName} casts on {sideWord}</h3>
            <p>
              {who} didn't use {aName} on {sideWord} in these {data.sample.maps} maps ({sideRounds} rounds).
              {sideRounds < LOW_SAMPLE_ROUNDS && <SampleWarn>very few rounds</SampleWarn>}
            </p>
          </div>
        )}

        <p className="footnote">
          <b>How to read this:</b> each position is where {player} was <b>standing</b> when the ability was used, not
          where the utility ended up (the data doesn't record that; for trapwires and other placed utility the two are
          usually a few metres apart, for thrown or long-range utility they can be far apart). "Setup" = used in the
          buy phase or the first {data.settings.setup_window_s} s of the round. Sample: {data.sample.maps} maps,{' '}
          {data.sample.rounds.defender ?? 0} defense and {data.sample.rounds.attacker ?? 0} attack rounds (
          {data.sample.events.join(', ')}). Data: GRID; minimap and callouts: valorant-api.com.
        </p>
      </div>
    </>
  )
}

function SpotMarker({ n, x, y, pct, hl }: { n: number; x: number; y: number; pct: number; hl: boolean }) {
  const size = 26 + pct * 1.6 // bigger ring = bigger share of casts
  const pos = { left: `${x * 100}%`, top: `${y * 100}%` }
  return (
    <>
      <div className={hl ? 'spot-ring hl' : 'spot-ring'} style={{ ...pos, width: size, height: size }} />
      <div className="spot-num" style={{ left: `calc(${x * 100}% + ${size / 2}px)`, top: `calc(${y * 100}% - ${size / 2}px)` }}>
        {n}
      </div>
    </>
  )
}
