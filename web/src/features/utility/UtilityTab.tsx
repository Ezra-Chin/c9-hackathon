// Utility tab: where a team's player on each agent stands when they use each ability, on the minimap.
// Filters (map, agent, side, ability) are driven by the team's utility index (/api/utility/{team}).

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Dropdown } from '../../components/Dropdown'
import {
  AGENTS,
  MAPS,
  abilityName,
  agentName,
  loadLocalPoints,
  loadUtility,
  mapName,
  monthRange,
  loadUtilityIndex,
  type LocalPoints,
  type Side,
  type SideSummary,
  type UtilityEntry,
  type UtilityFile,
} from '../../lib/data'
import { CalloutLabels } from '../../components/CalloutLabels'
import { ROUND_TYPE_LABEL, roundFilterOf, type RoundTypeFilter } from '../../lib/economy'
import { RoundTypeSeg } from '../../components/RoundTypeSeg'
import { gamesOnPatches, scopedRounds, scopedSummary, scopeFromUrl, scopeKeys, scopeToUrl, shortDate, type Scope } from './utilityScope'
import { countIn, patchLabel } from '../../lib/patch'
import { usePatch } from '../../lib/patchContext'
import { Heatmap } from '../../components/Heatmap'
import { AgentIcon, SampleWarn, Stat } from '../../components/ui'
import { LoadError } from '../../components/LoadError'
import { href } from '../../lib/state'
import { AddToPlaybook } from '../playbook/AddToPlaybook'
import { placeRingBadges, type Badge } from '../../lib/ringLayout'
import { plural, pluralWord } from '../../lib/text'

const SIDES: { id: Side; label: string }[] = [
  { id: 'defender', label: 'Defense' },
  { id: 'attacker', label: 'Attack' },
]
const MIN_ABILITY_CASTS = 5 // hide abilities with almost no casts (usually ultimates) unless that's all there is
const LOW_SAMPLE_ROUNDS = 5 // fewer rounds than this on a side = warn the coach
// "setup" = used in the buy phase or the first 15 s of the round (pipeline: utility.is_setup, SETUP_WINDOW_S)
const SETUP_WINDOW = 'buy phase or first 15 s'

// agent picker: grouped by role, in this order
const ROLES = ['Sentinel', 'Controller', 'Initiator', 'Duelist'] as const
const roleRank = (agent: string) => {
  const i = (ROLES as readonly string[]).indexOf(AGENTS[agent]?.role ?? '')
  return i < 0 ? ROLES.length : i
}
const roleGroup = (agent: string) => (AGENTS[agent]?.role ? `${AGENTS[agent].role}s` : 'Other')
const regionName = (r: string) => (['A', 'B', 'C'].includes(r) ? `${r} site area` : r)
/** "the C site area", "Mid", "the Attacker Side": a region inside a sentence */
const inRegion = (r: string) => (r === 'Mid' ? r : `the ${regionName(r)}`)

export function UtilityTab({ teamId, teamName, initialMap, initialAgent }: { teamId: string; teamName: string; initialMap?: string; initialAgent?: string }) {
  const [entries, setEntries] = useState<UtilityEntry[] | undefined>(undefined)
  useEffect(() => {
    loadUtilityIndex(teamId).then(setEntries)
  }, [teamId])
  return entries ? <UtilityPicker teamId={teamId} teamName={teamName} entries={entries} initialMap={initialMap} initialAgent={initialAgent} /> : null
}

/** Map + agent dropdowns (options = what the utility index says exists), then the view. */
function UtilityPicker({ teamId, teamName, entries: allEntries, initialMap, initialAgent }: { teamId: string; teamName: string; entries: UtilityEntry[]; initialMap?: string; initialAgent?: string }) {
  // patch filter: only map + agent combos played on the selected patches, with their map count on them
  const { sel, note } = usePatch()
  const entries = useMemo(
    () => (sel ? allEntries.map((e) => ({ ...e, maps: countIn(e.patches, sel) })).filter((e) => e.maps > 0) : allEntries),
    [allEntries, sel],
  )
  const maps = useMemo(() => {
    // one option per map, most-played first
    const best = new Map<string, number>()
    for (const e of entries) best.set(e.map, Math.max(best.get(e.map) ?? 0, e.maps))
    return [...best.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m)
  }, [entries])

  // a link from another page (match utility, map page) can preselect map and/or agent
  const mapFor = (m?: string, a?: string) => {
    if (m && maps.includes(m)) return m
    if (a) return [...entries].filter((e) => e.agent === a).sort((x, y) => y.maps - x.maps)[0]?.map ?? maps[0] ?? ''
    return maps[0] ?? ''
  }
  const [map, setMap] = useState(() => mapFor(initialMap, initialAgent))
  // sentinels, controllers, initiators, duelists; most-played first within each role
  const agentsOnMap = entries
    .filter((e) => e.map === map)
    .sort((a, b) => roleRank(a.agent) - roleRank(b.agent) || b.maps - a.maps || b.casts - a.casts)
  const [agent, setAgent] = useState(initialAgent && agentsOnMap.some((e) => e.agent === initialAgent) ? initialAgent : (agentsOnMap[0]?.agent ?? ''))
  // the URL's map / agent changed under us (back / forward, a link to another agent): follow it. Picking in the
  // dropdowns writes the URL too (scopeToUrl), which lands here with the values already picked: a no-op.
  const [urlSeen, setUrlSeen] = useState(`${initialMap}|${initialAgent}`)
  if (urlSeen !== `${initialMap}|${initialAgent}`) {
    setUrlSeen(`${initialMap}|${initialAgent}`)
    const m = mapFor(initialMap, initialAgent)
    if (m && m !== map) setMap(m)
    // (not when the URL only holds this map's fallback agent: the picked one comes back on a map they played it on)
    const shown = (agentsOnMap.find((e) => e.agent === agent) ?? agentsOnMap[0])?.agent
    if (initialAgent && initialAgent !== agent && (m !== map || initialAgent !== shown)) setAgent(initialAgent)
  }
  // if the chosen agent wasn't played on this map, fall back to the most-played one
  const entry = agentsOnMap.find((e) => e.agent === agent) ?? agentsOnMap[0]
  const [missed] = useState(() =>
    (initialMap && !maps.includes(initialMap)) || (initialAgent && !entries.some((e) => e.agent === initialAgent && (!initialMap || e.map === initialMap)))
      ? `No utility data for ${initialAgent ? agentName(initialAgent) : ''}${initialAgent && initialMap ? ' on ' : ''}${initialMap ? mapName(initialMap) : ''}. Showing the closest match.`
      : null,
  )

  if (entries.length === 0 && sel && allEntries.length) {
    return (
      <div className="card empty">
        <h3>No utility data for {teamName} on {note.replace(/ only$/, '')}</h3>
        <p>None of the games with ability data are on the selected patches.</p>
      </div>
    )
  }
  if (entries.length === 0) {
    return (
      <div className="card empty">
        <h3>No utility data yet for {teamName}</h3>
        <p>None of these matches came with ability data.</p>
      </div>
    )
  }

  const selectors = (
    <>
      <div>
          <div className="filter-label">MAP</div>
          <Dropdown aria-label="Map" value={map} onChange={setMap} options={maps.map((m) => ({ value: m, label: mapName(m) }))} />
        </div>
        <div>
          <div className="filter-label">AGENT</div>
          <Dropdown
            aria-label="Agent"
            value={entry?.agent ?? ''}
            onChange={setAgent}
            options={agentsOnMap.map((e) => ({
              value: e.agent,
              label: agentName(e.agent),
              sub: `${plural(e.maps, 'map')} (${e.players.join(', ')})`,
              icon: <AgentIcon agent={e.agent} size={22} />,
              group: roleGroup(e.agent),
            }))}
          />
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
  // side / ability / round type start from the URL (?side=attacker&ability=trapwire&rt=full), so links (and the
  // Playbook's "Open" on a piece of evidence) come back to exactly this view
  const [side, setSide] = useState<Side>(() => (urlParam('side') === 'attacker' ? 'attacker' : 'defender'))
  const [ability, setAbility] = useState(() => urlParam('ability'))
  const [roundType, setRoundType] = useState<RoundTypeFilter>(() => {
    const rt = urlParam('rt')
    return roundFilterOf(rt)
  })
  const [hoverSpot, setHoverSpot] = useState<number | null>(null)
  // the minimap's width in px, so the ring badges are laid out at the size they're drawn
  const [mapEl, setMapEl] = useState<HTMLDivElement | null>(null)
  const [mapW, setMapW] = useState(0)
  useEffect(() => {
    if (!mapEl) return
    const update = () => setMapW(mapEl.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(mapEl)
    return () => ro.disconnect()
  }, [mapEl])
  const { sel, note: patchNote } = usePatch()
  // match scope: all games (default) | the last game on this map | a custom pick; kept in the URL
  const [{ scope, picked }, setScopeState] = useState(scopeFromUrl)
  const setScope = (next: Scope, nextPicked = picked) => setScopeState({ scope: next, picked: nextPicked })

  useEffect(() => {
    if (data) scopeToUrl(data.map.name.toLowerCase(), data.agent, scope, picked, { side, ability, rt: roundType })
  }, [data, scope, picked, side, ability, roundType])

  const [attempt, setAttempt] = useState(0) // "Try again" after a failed load
  useEffect(() => {
    loadUtility(teamId, file).then(setData)
    loadLocalPoints(teamId, file).then((p) => {
      setLocal(p)
      if (!p) setView('heatmap')
    })
  }, [teamId, file, attempt])

  const abilities = useMemo(() => {
    if (!data) return []
    const total = (a: string) => Object.values(data.abilities[a]).reduce((n, s) => n + (s?.casts ?? 0), 0)
    const all = Object.keys(data.abilities).sort((a, b) => total(b) - total(a))
    const shown = all.filter((a) => total(a) >= MIN_ABILITY_CASTS)
    return shown.length ? shown : all
  }, [data])
  const current = abilities.includes(ability) ? ability : abilities[0]

  if (data === undefined) return <section className="card filters util-filters">{selectors}</section>
  if (data === null)
    return (
      <LoadError
        title="Couldn't load this utility map"
        onRetry={() => {
          setData(undefined)
          setAttempt((n) => n + 1)
        }}
      />
    )

  const mapRef = MAPS[data.map.name.toLowerCase()]
  // games on the selected patches (all games with no patch filter), newest first
  const games = gamesOnPatches(data, sel)
  // null = all matches on all patches (exact pipeline summaries); otherwise the selected games' per-game cells, summed here
  const keys = scopeKeys(games, scope, picked, !!sel)
  // round-type filter: "all" = the original summaries, otherwise the per-round-type split
  const source = (rt: RoundTypeFilter) => (rt === 'all' ? data.abilities : (data.by_round_type?.[rt] ?? {}))
  const summaryOf = (rt: RoundTypeFilter) =>
    !current ? undefined : keys ? scopedSummary(data, keys, current, side, rt, mapRef) : source(rt)[current]?.[side]
  const s = summaryOf(roundType)
  const allPoints = local?.points[current]?.[side] ?? []
  const points = allPoints.filter((p) => (roundType === 'all' || (roundType === 'bonus' ? p[5] === 1 : p[3] === roundType)) && (!keys || keys.has(p[4] ?? '')))
  const roundsOf = (rt: RoundTypeFilter) =>
    keys ? scopedRounds(games, keys, side, rt) : rt === 'all' ? (data.sample.rounds[side] ?? 0) : (data.sample.rounds_by_type?.[rt]?.[side] ?? 0)
  const castsOf = (rt: RoundTypeFilter) => summaryOf(rt)?.casts ?? 0
  const scopeGames = keys ? games.filter((g) => keys.has(g.key)) : games
  const gameLine = (g: (typeof games)[number]) => `vs ${g.opponent}, ${shortDate(g.date)} (patch ${patchLabel(g.patch)})`
  const scopeLabel =
    (scope === 'last' && games[0] ? `Last match: ${gameLine(games[0])}` : scope === 'custom' ? `${scopeGames.length} of ${plural(games.length, 'match')}` : 'All matches') +
    (patchNote ? ` · ${patchNote}` : '')
  const togglePick = (k: string) => {
    const next = new Set(scope === 'custom' ? picked : scopeGames.map((g) => g.key))
    if (next.has(k)) next.delete(k)
    else next.add(k)
    setScope('custom', next)
  }
  const rtWord = roundType === 'all' ? '' : ` ${ROUND_TYPE_LABEL[roundType].toLowerCase()}`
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
  const sideRounds = roundsOf(roundType)
  const topRegion = s?.regions[0]
  const headline = !s || !topRegion
    ? ''
    : topRegion.pct >= 60
      ? <>{who} lives in {inRegion(topRegion.region)}</>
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
      <div className="span-all util-row">
      <div>
        <div className="filter-label">MATCHES</div>
        {games.length ? (
          <div className="seg">
            <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
              All matches<span className="seg-n">{games.length}</span>
            </button>
            <button className={scope === 'last' ? 'on' : ''} onClick={() => setScope('last')} title={games[0] && gameLine(games[0])}>
              {sel ? 'Last match on these patches' : 'Last match on this map'}
            </button>
            <button className={scope === 'custom' ? 'on' : ''} onClick={() => setScope('custom', picked.size ? picked : new Set(games.map((g) => g.key)))}>
              Custom{scope === 'custom' && <span className="seg-n">{scopeGames.length}</span>}
            </button>
          </div>
        ) : sel && data.games?.length ? (
          <div className="dim small">no games on the selected patches</div>
        ) : (
          <div className="dim small">not available for this sample</div>
        )}
      </div>
      <div>
        <div className="filter-label">ROUND TYPE</div>
        {data.by_round_type ? (
          <RoundTypeSeg value={roundType} onChange={setRoundType} count={roundsOf} bonus />
        ) : (
          <div className="dim small">not available for this sample</div>
        )}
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
      {scope === 'custom' && (
        <div className="span-all">
          <div className="filter-label">
            GAMES ON {data.map.name.toUpperCase()} WITH {agentLabel.toUpperCase()}
            <button className="mv-mini" onClick={() => setScope('custom', new Set(games.map((g) => g.key)))}>select all</button>
            <button className="mv-mini" onClick={() => setScope('custom', new Set())}>none</button>
          </div>
          <div className="scope-games">
            {games.map((g) => (
              <label key={g.key} className={keys?.has(g.key) ? 'on' : ''}>
                <input type="checkbox" checked={!!keys?.has(g.key)} onChange={() => togglePick(g.key)} />
                <span className="sg-date">{shortDate(g.date)}</span>
                <span className="sg-patch">{patchLabel(g.patch)}</span>
                <span className="sg-opp">vs {g.opponent}</span>
                <span className="sg-score">{g.score[0]}–{g.score[1]}</span>
                <b className={g.won ? 'sg-w' : 'sg-l'}>{g.won ? 'W' : 'L'}</b>
              </label>
            ))}
          </div>
        </div>
      )}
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
        <div className="rt-sample">
          {scopeLabel} · {roundType === 'all' ? 'all rounds' : ROUND_TYPE_LABEL[roundType]}: <b>{castsOf(roundType)}</b> {aName}{' '}
          {pluralWord(castsOf(roundType), 'cast')} over <b>{sideRounds}</b> {sideWord} {pluralWord(sideRounds, 'round')}
        </div>
        {keys && keys.size === 0 && <div className="low-sample mild">No games selected. Tick at least one game above.</div>}
        {(sideRounds < LOW_SAMPLE_ROUNDS || (s && s.casts < LOW_SAMPLE_ROUNDS)) && (
          <div className="low-sample">
            Low sample: only {plural(sideRounds, `${rtWord.trim() ? `${rtWord.trim()} ` : ''}${sideWord} round`)}
            {s ? ` and ${plural(s.casts, 'cast')}` : ''} on this map.
          </div>
        )}
        {scopeGames.length > 0 && scopeGames.length < 3 && sideRounds >= LOW_SAMPLE_ROUNDS && (
          <div className="low-sample mild">
            Based on {plural(scopeGames.length, 'map')} only.
          </div>
        )}

        {s ? (
          <>
            <section className="stats">
              {keys ? (
                <Stat
                  k="Maps"
                  v={scopeGames.length}
                  sub={scopeGames.length === 1 ? `${gameLine(scopeGames[0])} · ${scopeGames[0].score.join('–')}` : `of ${games.length} on this map${patchNote ? ` (${patchNote})` : ''}`}
                />
              ) : (
                <Stat k="Maps" v={data.sample.maps} sub={`${plural(data.sample.series, 'match')} · ${monthRange(data.sample.first, data.sample.last)}`} />
              )}
              <Stat k={`${roundType === 'all' ? 'Rounds' : ROUND_TYPE_LABEL[roundType] + ' rounds'} on ${sideWord}`} v={s.rounds} sub={`used in ${s.rounds_with_cast} of them`} />
              <Stat k={`${aName} casts`} v={s.casts} />
              <Stat k="Per round" v={s.per_round.toFixed(1)} sub={`per ${sideWord} round`} />
              {/* one definition of setup everywhere on this tab: the card, the read and the dot colors */}
              <Stat k="Setup" v={s.setup_pct === 0 ? 'None' : `${Math.round(s.setup_pct)}%`} sub={s.setup_pct === 0 ? 'all mid-round' : SETUP_WINDOW} />
            </section>

            <section className="body">
              <div className="card map-card">
                <div className="map-head">
                  <h2 style={{ minWidth: 0 }}>
                    <AgentIcon agent={data.agent} size={26} />
                    {/* one line: the map is in the picker and breadcrumb; long names end in "…" instead of wrapping */}
                    <span style={{ fontSize: 'inherit', color: 'inherit', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                      {who} · {aName} on {sideWord}
                    </span>
                  </h2>
                  <span style={{ whiteSpace: 'nowrap', flex: 'none', marginLeft: 12 }}>
                    {plural(view === 'dots' ? points.length : s.casts, 'cast')}
                    {roundType !== 'all' && ` · ${ROUND_TYPE_LABEL[roundType]}`}
                    <AddToPlaybook
                      teamId={teamId}
                      map={data.map.name.toLowerCase()}
                      evidence={{
                        type: 'utility',
                        title: `${player} ${aName}, ${sideWord}${roundType !== 'all' ? `, ${ROUND_TYPE_LABEL[roundType].toLowerCase()} rounds` : ''}`,
                        stat:
                          (topRegion ? `${Math.round(topRegion.pct)}% from ${inRegion(topRegion.region)}` : plural(s.casts, 'cast')) +
                          (s.spots[0] ? `; top spot ${s.spots[0].label} (${Math.round(s.spots[0].pct)}%)` : '') +
                          (s.setup_pct ? `; ${Math.round(s.setup_pct)}% set up early` : '; all mid-round'),
                        sample: `${plural(s.casts, 'cast')} over ${plural(sideRounds, `${sideWord} round`)} · ${scopeLabel}`,
                        route: href(teamId, 'utility', [], {
                          map: data.map.name.toLowerCase(),
                          agent: data.agent,
                          side: side === 'attacker' ? side : undefined,
                          ability: current,
                          rt: roundType === 'all' ? undefined : roundType,
                          scope: scope === 'last' ? 'last' : undefined,
                          games: scope === 'custom' ? [...picked].join(',') : undefined,
                        }),
                        layer: { kind: 'utility', team: teamId, map: data.map.name.toLowerCase(), file, agent: data.agent, ability: current ?? '', side, round_type: roundType, games: keys ? [...keys] : null },
                      }}
                    />
                  </span>
                </div>
                <div className="minimap" ref={setMapEl}>
                  {mapRef && <img className="base" src={mapRef.minimap} alt={`${data.map.name} minimap`} />}
                  {view === 'heatmap' && <Heatmap bins={s.heatmap.bins} cells={s.heatmap.cells} />}
                  {view === 'dots' &&
                    points.map(([x, y, setup], i) => (
                      <div
                        key={i}
                        className={setup ? 'dot' : 'dot mid'}
                        style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
                      />
                    ))}
                  {(() => {
                    const top = s.spots.slice(0, 5)
                    const at = placeRingBadges(top.map((sp) => ({ x: sp.x, y: sp.y, size: ringSize(sp.pct) })), mapRef?.callouts, mapW) // no stacked numbers
                    // rings under the callout names (a spot sits on its own callout, so its name stays readable), numbers on top
                    return (
                      <>
                        {top.map((sp, i) => <div key={i} className={hoverSpot === i ? 'spot-ring hl' : 'spot-ring'} style={{ left: `${sp.x * 100}%`, top: `${sp.y * 100}%`, width: ringSize(sp.pct), height: ringSize(sp.pct) }} />)}
                        {mapRef && <CalloutLabels callouts={mapRef.callouts} />}
                        {top.map((sp, i) => <SpotBadge key={i} n={i + 1} x={sp.x} y={sp.y} pct={sp.pct} hl={hoverSpot === i} badge={at[i]} />)}
                      </>
                    )
                  })()}
                </div>
                <div className="map-legend">
                  {view === 'dots' ? (
                    <>
                      <span><i style={{ background: 'var(--accent)' }} />Setup</span>
                      <span><i style={{ background: 'var(--warm)' }} />Mid-round</span>
                    </>
                  ) : (
                    <span>Fewer<span className="ramp" />More casts</span>
                  )}
                  <span>① – ⑤ top spots</span>
                </div>
                {local === null && (
                  <div className="notice">
                    Cast positions didn't load. Showing the heatmap.
                  </div>
                )}
              </div>

              <div className="side-col">
                <div className="card read">
                  <div className="eyebrow">The read</div>
                  <h3>{headline}</h3>
                  <p>{read(s.read ?? writeRead(s, playerName ?? agentLabel, sideWord, aName))}</p>
                  <div className="mini">
                    <div>
                      <div className="filter-label">ON {topRegion?.region.toUpperCase()}</div>
                      <div className="big">{Math.round(topRegion?.pct ?? 0)}%</div>
                    </div>
                  </div>
                </div>

                <div className="card spots">
                  <h3>Top spots</h3>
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
                        <div className="toward">{sp.toward ? `toward ${sp.toward} · ` : ''}{plural(sp.rounds, 'round')}</div>
                        <div className="bar"><span style={{ width: `${(sp.pct / s.spots[0].pct) * 100}%` }} /></div>
                      </div>
                      <div className="pct">
                        {Math.round(sp.pct)}%<span className="cnt">{plural(sp.count, 'cast')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </>
        ) : (
          <div className="card empty">
            <h3>No {aName} casts on {sideWord}{roundType !== 'all' && ` in ${ROUND_TYPE_LABEL[roundType].toLowerCase()} rounds`}</h3>
            <p>
              {who} didn't use {aName} on {sideWord} in{roundType !== 'all' && ` the${rtWord} rounds of`} these {plural(keys ? scopeGames.length : data.sample.maps, 'map')} ({plural(sideRounds, `${rtWord.trim() ? `${rtWord.trim()} ` : ''}round`)}).
              {sideRounds < LOW_SAMPLE_ROUNDS && <SampleWarn>very few rounds</SampleWarn>}
            </p>
          </div>
        )}
      </div>
    </>
  )
}

/** One value of the hash query (?side=attacker -> 'attacker'), '' if missing. */
function urlParam(key: string): string {
  return new URLSearchParams(window.location.hash.split('?')[1] ?? '').get(key) ?? ''
}

/** Same sentence the pipeline writes for "all rounds" (the per-round-type summaries leave it out to stay small). */
function writeRead(s: SideSummary, player: string, sideWord: string, ability: string) {
  const top = s.regions[0]
  const topSpot = top && s.spots.find((sp) => sp.region === top.region)
  return (
    `On ${sideWord}, ${player} uses ${s.per_round.toFixed(1)} ${ability} a round (in ${s.rounds_with_cast} of ${plural(s.rounds, `${sideWord} round`)}), ${timing(s.setup_pct)}. ` +
    (top ? `${Math.round(top.pct)}% are used from ${inRegion(top.region)}` : '') +
    // the spot named here sits in that same part of the map (the overall top spot can be elsewhere)
    (topSpot ? `, most often near ${topSpot.label} (${Math.round(topSpot.pct)}%).` : '.')
  )
}

/** Same as the pipeline's timing(): "96% set up in the buy phase or the first 15 s"; 0% reads as "all mid-round". */
const timing = (setupPct: number) => {
  if (setupPct === 0) return 'all mid-round'
  const when = 'in the buy phase or the first 15 s'
  return setupPct === 100 ? `all set up ${when}` : `${Math.round(setupPct)}% set up ${when}`
}

const ringSize = (pct: number) => 22 + pct * 1.2 // bigger ring = bigger share of casts

/** A top spot's number (and the thin line back to its ring when it had to move away). */
function SpotBadge({ n, x, y, pct, hl, badge }: { n: number; x: number; y: number; pct: number; hl: boolean; badge: Badge }) {
  const size = ringSize(pct)
  const pos = { left: `${x * 100}%`, top: `${y * 100}%` }
  // a badge pushed away from a crowded ring gets a thin line back to the ring's edge
  const d = Math.hypot(badge.dx, badge.dy)
  const angle = Math.atan2(badge.dy, badge.dx)
  const len = d - size / 2 - 10
  return (
    <>
      {badge.leader && len > 2 && (
        <div
          style={{
            ...pos,
            position: 'absolute',
            width: len,
            height: 1.5,
            background: hl ? 'var(--accent)' : 'rgba(255, 255, 255, .75)',
            transformOrigin: '0 50%',
            transform: `rotate(${angle}rad) translateX(${size / 2}px)`,
            pointerEvents: 'none',
          }}
        />
      )}
      <div
        className="spot-num"
        style={{ left: `calc(${x * 100}% + ${badge.dx}px)`, top: `calc(${y * 100}% + ${badge.dy}px)`, ...(hl && { background: 'var(--accent)' }) }}
      >
        {n}
      </div>
    </>
  )
}
