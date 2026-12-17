// Weapons tab: pick a gun (Operator, Odin, ...), then who holds it, on which side, how often it gets kills,
// when, and from where. Every gun gets the same page; the list of guns comes from the data (stats.weapons, in the
// order of WEAPONS in pipeline/queries/stats.py), so adding one is a one-line change there.
//
// Filters live in the URL (?gun=odin&player=&side=&fb=1&map=&view=pin|heat&pos=victim; no gun = Operator) and work
// together: player + side + "first kills only" narrow every number on the page; map picks the minimap.
// Numbers come from the count cubes in /api/stats/{team} (aggregates). The Pinpoint view reads every kill with the gun
// from /api/weapons/{gun}/{team} (per-event, local); without it the page shows the heatmap.

import { useEffect, useMemo, useState } from 'react'
import { Heatmap } from '../../components/Heatmap'
import { agentName, loadLocalWeapon, mapName, pctText, weaponName, type LocalWeaponKill, type Side, type StatsFile, type TeamFile, type WeaponBlock } from '../../lib/data'
import { href, navigate } from '../../lib/state'
import { AgentWho, Empty, Minimap, SampleWarn, Stat } from '../../components/ui'
import { inSel, patchesParam } from '../../lib/patch'
import { AddToPlaybook } from '../playbook/AddToPlaybook'
import { heatCells, topSpots } from './weaponCube'
import { usePatch } from '../../lib/patchContext'
import { AggressionPanel } from './AggressionPanel'

type Query = Record<string, string>
const DEFAULT_GUN = 'operator'
const SIDE_WORD: Record<Side, string> = { defender: 'Defense', attacker: 'Attack' }
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const clock = (t: number) => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0')}`

export function WeaponsTab({ team, stats, query }: { team: TeamFile; stats: StatsFile | null | undefined; query: Query }) {
  if (stats === undefined) return <p className="lede">Loading…</p>
  if (stats === null) return <Empty title="No weapon data">The local API didn't send this team's stats. Is Recon running (<code>make dev</code>)?</Empty>
  if (!stats.weapons || !Object.keys(stats.weapons).length)
    return <Empty title="No weapon data">This team's stats have no weapon section.</Empty>
  const weapons = stats.weapons
  const guns = Object.keys(weapons)
  const gun = query.gun && weapons[query.gun] ? query.gun : weapons[DEFAULT_GUN] ? DEFAULT_GUN : guns[0]
  const o = weapons[gun]
  const G = weaponName(gun)
  const rounds = (o.rounds.attacker ?? 0) + (o.rounds.defender ?? 0)
  // switching gun keeps the other filters, except a player who never used the new gun
  const pick = (g: string) =>
    navigate(href(team.team.id, 'weapons', [], { ...query, gun: g === DEFAULT_GUN ? '' : g, player: weapons[g].players.some((p) => p.id === query.player) ? query.player : '' }), true)
  return (
    <>
      <div className="gun-picker">
        <div className="filter-label">GUN</div>
        <div className="seg">
          {guns.map((g) => (
            <button key={g} className={g === gun ? 'on' : ''} aria-pressed={g === gun} onClick={() => pick(g)} title={`${weapons[g].kills} ${weaponName(g)} kills`}>
              {weaponName(g)} <span className="seg-n">{weapons[g].kills}</span>
            </button>
          ))}
        </div>
      </div>
      {o.kills === 0 && o.players.length === 0 ? (
        <Empty title={`${team.team.name} barely uses the ${G}`}>
          No {G} kills and no player held one in 5+ rounds across {stats.sample.maps} maps ({rounds} rounds).
        </Empty>
      ) : (
        <WeaponView key={gun} team={team} stats={stats} gun={gun} o={o} query={query} />
      )}
    </>
  )
}

function WeaponView({ team, stats, gun, o, query }: { team: TeamFile; stats: StatsFile; gun: string; o: WeaponBlock; query: Query }) {
  const cube = o.cube
  const G = weaponName(gun)
  const id = team.team.id
  const rounds = (o.rounds.attacker ?? 0) + (o.rounds.defender ?? 0)
  const player = o.players.some((p) => p.id === query.player) ? query.player : ''
  const side: Side | '' = query.side === 'defender' || query.side === 'attacker' ? query.side : ''
  const fbOnly = query.fb === '1'
  const shooter = query.pos !== 'victim'
  const set = (patch: Query) => navigate(href(id, 'weapons', [], { ...query, ...patch }), true)

  // Per-kill positions exist only on a machine that ran the pipeline (licensed data, never deployed).
  const [local, setLocal] = useState<LocalWeaponKill[] | null | undefined>(undefined)
  const { sel, note, available } = usePatch() // the numbers already come patch-filtered (TeamPage); pins are filtered here
  useEffect(() => {
    loadLocalWeapon(gun, id).then(setLocal)
  }, [gun, id])
  const view: 'pin' | 'heat' = local && query.view !== 'heat' ? 'pin' : 'heat'

  // ---- every number below goes through these: player + side filters, then "first kills only"
  const who = (p: string) => !player || p === player
  const onSide = (s: Side) => !side || s === side
  const kRows = cube.kills.filter((r) => who(r[1]) && onSide(r[2])) // all kills with this gun under player + side
  const rows = fbOnly ? kRows.filter((r) => r[3]) : kRows // what the page counts
  const opKills = sum(kRows, (r) => r[5])
  const firstKills = sum(kRows, (r) => (r[3] ? r[5] : 0))
  const kills = sum(rows, (r) => r[5])
  const killWord = fbOnly ? 'first kills' : `${G} kills`
  const sample = `${plural(firstKills, 'first kill')} of ${plural(opKills, `${G} kill`)}`
  const bySide = (s: Side) => sum(rows, (r) => (r[2] === s ? r[5] : 0))
  // rounds + rounds holding the gun: the team's ('' rows) or one player's; side filter applies, "first kills only" can't
  const held = cube.held.filter((r) => r[1] === player && onSide(r[2]))
  const heldOn = (s: Side, map?: string) => {
    const hs = held.filter((r) => r[2] === s && (!map || r[0] === map))
    return { rounds: sum(hs, (r) => r[3]), op: sum(hs, (r) => r[4]) }
  }
  const opRounds = sum(held, (r) => r[4])
  const timing = o.timing.map((t, i) => ({ label: t.label, kills: sum(rows, (r) => (r[4] === i ? r[5] : 0)) }))
  const maxT = Math.max(1, ...timing.map((t) => t.kills))
  // the player's main (most-played) agent, the same label as the Players tab; gunAgentOf = the agent most of
  // their kills with this gun came on, shown as a note when it differs (mitch: Breach main, Op kills on KAY/O)
  const gunAgentOf = (pid: string) =>
    Object.entries(o.players.find((p) => p.id === pid)?.agents ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]
  const mainOf = (pid: string) => stats.players.find((p) => p.id === pid)?.agents[0]?.agent ?? gunAgentOf(pid)
  const nameOf = (pid: string) => o.players.find((p) => p.id === pid)?.name ?? '?'

  const players = o.players
    .map((p) => {
      const pr = cube.kills.filter((r) => r[1] === p.id && onSide(r[2]))
      const ph = cube.held.filter((r) => r[1] === p.id && onSide(r[2]))
      const pRounds = sum(ph, (r) => r[3])
      const pOp = sum(ph, (r) => r[4])
      return {
        ...p,
        all: sum(pr, (r) => r[5]),
        fb: sum(pr, (r) => (r[3] ? r[5] : 0)),
        def: sum(pr, (r) => (r[2] === 'defender' && (!fbOnly || r[3]) ? r[5] : 0)),
        atk: sum(pr, (r) => (r[2] === 'attacker' && (!fbOnly || r[3]) ? r[5] : 0)),
        fRounds: pRounds,
        fOp: pOp,
      }
    })
    .sort((a, b) => (fbOnly ? b.fb - a.fb : b.all - a.all) || b.fOp - a.fOp)

  // ---- maps (dropdown shows the filtered count per map)
  const mapKills = (mk: string) => sum(rows, (r) => (r[0] === mk ? r[5] : 0))
  const mapAll = (mk: string) => sum(kRows, (r) => (r[0] === mk ? r[5] : 0))
  const mapHeld = (mk: string) => {
    const hs = held.filter((r) => r[0] === mk)
    return { rounds: sum(hs, (r) => r[3]), op: sum(hs, (r) => r[4]) }
  }
  const maps = Object.keys(o.maps).sort((a, b) => mapKills(b) - mapKills(a) || mapAll(b) - mapAll(a) || o.maps[b].held_rounds - o.maps[a].held_rounds)
  const map = query.map && o.maps[query.map] ? query.map : maps[0]
  const mk = map ? mapKills(map) : 0
  const mh = map ? mapHeld(map) : { rounds: 0, op: 0 }

  const heatRows = cube.heat[map ?? '']
  const cells = useMemo(() => heatCells(heatRows, player, side, fbOnly, shooter), [heatRows, player, side, fbOnly, shooter])
  const bins = o.maps[map ?? '']?.heatmap.bins ?? 40
  const spots = topSpots(cube.spots, map ?? '', player, side, fbOnly)

  const pins = (local ?? []).filter((k) => inSel(sel, k.patch) && k.map === map && who(k.p) && onSide(k.side) && (!fbOnly || k.fb) && k.kxy && k.vxy)

  const def = heldOn('defender')
  const atk = heldOn('attacker')
  const scope = [player && nameOf(player), side && SIDE_WORD[side].toLowerCase()].filter(Boolean).join(', ')

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{G} profile · {team.team.name}</div>
          <h1>Who holds the {G}, and where it hits</h1>
          <p className="lede">
            {note && <b className="patch-note">{note}: </b>}
            {stats.sample.maps} maps, {rounds.toLocaleString()} rounds. {/^[AEIOU]/.test(G) ? 'An' : 'A'} "{G} round" = a player held the {G} when the buy phase ended.
          </p>
        </div>
      </div>

      <section className="card filters op-filters">
        <div>
          <div className="filter-label">PLAYER</div>
          <select value={player} onChange={(e) => set({ player: e.target.value })}>
            <option value="">Whole team</option>
            {o.players.map((p) => (
              <option key={p.id} value={p.id}>
                {mainOf(p.id) ? `${agentName(mainOf(p.id)!)} (${p.name})` : p.name} · {p.kills} {G} kills
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="filter-label">SIDE</div>
          <div className="seg">
            {(['', 'defender', 'attacker'] as const).map((s) => (
              <button key={s} className={side === s ? 'on' : ''} aria-pressed={side === s} onClick={() => set({ side: s })}>
                {s ? SIDE_WORD[s] : 'Both'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="filter-label">{G.toUpperCase()} KILLS</div>
          <div className="seg">
            <button className={!fbOnly ? 'on' : ''} aria-pressed={!fbOnly} onClick={() => set({ fb: '' })}>
              All {G} kills <span className="seg-n">{opKills}</span>
            </button>
            <button className={fbOnly ? 'on' : ''} aria-pressed={fbOnly} onClick={() => set({ fb: '1' })} title={`Only ${G} kills that were the first kill of the round`}>
              First kills only <span className="seg-n">{firstKills}</span>
            </button>
          </div>
        </div>
        <div className="op-sample">
          <div className="filter-label">SAMPLE{scope && ` · ${scope.toUpperCase()}`}</div>
          <div>
            <b>{sample}</b>
            {fbOnly ? <span className="dim small"> · counting first kills only</span> : <span className="dim small"> · counting all {G} kills</span>}
          </div>
        </div>
      </section>

      <section className="stats">
        <Stat k={fbOnly ? `${G} first kills` : `${G} kills`} v={kills} sub={`${bySide('defender')} on defense · ${bySide('attacker')} on attack`} tone="accent" />
        <Stat k="First kills" v={firstKills} sub={opKills ? `${pctText((100 * firstKills) / opKills)} of ${plural(opKills, `${G} kill`)} open the round` : `no ${G} kills`} />
        <Stat k={`${G} on defense`} v={pctText(def.rounds ? (100 * def.op) / def.rounds : null)} sub={side === 'attacker' ? 'side filter: attack' : `${def.op} of ${def.rounds} defense rounds${player ? ` (${nameOf(player)})` : ''}`} />
        <Stat k={`${G} on attack`} v={pctText(atk.rounds ? (100 * atk.op) / atk.rounds : null)} sub={side === 'defender' ? 'side filter: defense' : `${atk.op} of ${atk.rounds} attack rounds${player ? ` (${nameOf(player)})` : ''}`} />
        <Stat
          k={fbOnly ? `First kills per ${G} round` : `Kills per ${G} round`}
          v={opRounds ? (kills / opRounds).toFixed(2) : '–'}
          sub={`${kills} ${killWord} ÷ ${opRounds} rounds the ${G} was held`}
        />
      </section>

      <section className="two-col">
        <div className="card list-card">
          <h2>{G} players</h2>
          <div className="sub">
            {fbOnly ? `${G} first kills (of all their ${G} kills)` : `${G} kills, first kills`} and how often they hold it at round start
            {side && ` · ${SIDE_WORD[side].toLowerCase()} only`}
          </div>
          {players.map((p) => (
            <div key={p.id} className={player && p.id !== player ? 'roster-row faded' : 'roster-row'}>
              <a href={href(id, 'players', [p.id])}>
                <AgentWho agent={mainOf(p.id)} player={p.name} />
                {gunAgentOf(p.id) && gunAgentOf(p.id) !== mainOf(p.id) && (
                  <span className="dim small gun-agent">
                    {' '}
                    · {G} kills mostly on {agentName(gunAgentOf(p.id)!)}
                  </span>
                )}
              </a>
              <div className="op-nums">
                {fbOnly ? (
                  <span>
                    <b>{p.fb}</b> first kills <span className="dim small">of {p.all}</span>
                  </span>
                ) : (
                  <>
                    <span>
                      <b>{p.all}</b> kills
                    </span>
                    <span>
                      <b>{p.fb}</b> first
                    </span>
                  </>
                )}
                <span>
                  <b>{pctText(p.fRounds ? (100 * p.fOp) / p.fRounds : null)}</b> {G} rounds <span className="dim small">({p.fOp}/{p.fRounds})</span>
                </span>
                <span className="dim small">
                  DEF {p.def} · ATK {p.atk}
                </span>
              </div>
            </div>
          ))}
        </div>
        <div className="card list-card">
          <h2>When the {G} kills</h2>
          <div className="sub">
            Seconds after the barriers drop · {kills} {killWord}
            {scope && ` · ${scope}`}
          </div>
          {timing.map((t) => (
            <div key={t.label} className="side-bar op-time">
              <span className="side-label">{t.label}</span>
              <span className="bar">
                <span className="good" style={{ width: `${(100 * t.kills) / maxT}%` }} />
              </span>
              <span className="side-pct">{t.kills}</span>
              <span className="dim small side-n">{kills ? pctText((100 * t.kills) / kills) : '–'}</span>
            </div>
          ))}
          {kills < 20 && (
            <p className="dim small">
              <SampleWarn>small sample</SampleWarn> only {kills} {killWord} with these filters.
            </p>
          )}
        </div>
      </section>

      {map && (
        <section className="section">
          <div className="section-head">
            <h2>Where the {G} kills come from</h2>
            <select value={map} onChange={(e) => set({ map: e.target.value })}>
              {maps.map((k) => {
                const h = mapHeld(k)
                return (
                  <option key={k} value={k}>
                    {mapName(k)} · {mapKills(k)} {killWord} · {G} in {pctText(h.rounds ? (100 * h.op) / h.rounds : null)} of rounds
                  </option>
                )
              })}
            </select>
          </div>
          <section className="body">
            <div className="card map-card">
              <div className="map-head">
                <h2>
                  {mapName(map)}: {G} {fbOnly ? 'first kills' : 'kills'}
                </h2>
                <span>
                  {fbOnly ? `${mk} first kills of ${mapAll(map)} ${G} kills` : `${mk} ${G} kills`} · {mh.op} {G} rounds of {mh.rounds}
                  {mk < 10 && <SampleWarn>few kills</SampleWarn>}
                  <AddToPlaybook
                    teamId={id}
                    map={map}
                    evidence={{
                      type: 'weapons',
                      title: `${G}${player ? ` (${nameOf(player)})` : ''} ${fbOnly ? 'first kills' : 'kills'} on ${mapName(map)}${side ? `, ${SIDE_WORD[side].toLowerCase()}` : ''}`,
                      stat:
                        `${mk} ${killWord} on ${mapName(map)}` +
                        (spots[0] && mk ? `; top spot ${spots[0].zone} (${pctText((100 * spots[0].count) / mk)})` : '') +
                        `; ${G} held in ${pctText(mh.rounds ? (100 * mh.op) / mh.rounds : null)} of rounds`,
                      sample: `${note ? `${note}: ` : ''}${mk} ${killWord}, ${mh.op} ${G} rounds of ${mh.rounds} on ${mapName(map)} (all maps: ${sample})`,
                      route: href(id, 'weapons', [], { ...query, map }),
                      layer: { kind: 'weapon', team: id, map, gun, player, side, fb: fbOnly, pos: shooter ? 'shooter' : 'victim', patches: patchesParam(sel, available) },
                    }}
                  />
                </span>
              </div>
              <div className="op-view-bar">
                <div className="seg">
                  <button className={view === 'heat' ? 'on' : ''} aria-pressed={view === 'heat'} onClick={() => set({ view: 'heat' })}>
                    Heatmap
                  </button>
                  <button className={view === 'pin' ? 'on' : ''} aria-pressed={view === 'pin'} disabled={!local} onClick={() => set({ view: '' })} title={local ? '' : 'Pinpoints need the local API'}>
                    Pinpoint
                  </button>
                </div>
                {view === 'heat' && (
                  <div className="seg">
                    <button className={shooter ? 'on' : ''} aria-pressed={shooter} onClick={() => set({ pos: '' })}>
                      Shooter spot
                    </button>
                    <button className={!shooter ? 'on' : ''} aria-pressed={!shooter} onClick={() => set({ pos: 'victim' })}>
                      Victim spot
                    </button>
                  </div>
                )}
              </div>
              <Minimap map={map}>
                {view === 'heat' ? <Heatmap bins={bins} cells={cells} /> : <Pinpoints kills={pins} teamId={id} />}
              </Minimap>
              <div className="map-legend">
                {view === 'heat' ? (
                  <span>
                    Fewer<span className="ramp" />
                    More · position = where the {shooter ? `${G} player stood (shot from)` : 'victim was (where it hit)'}
                  </span>
                ) : (
                  <>
                    <span>
                      <i className="op-k" />
                      {G} player (shot from)
                    </span>
                    <span>
                      <i className="op-v" />
                      Victim (where it hit)
                    </span>
                    {!fbOnly && (
                      <span>
                        <i className="op-k op-fb" />
                        First kill of the round
                      </span>
                    )}
                    <span className="dim">{pins.length} kills · hover for details, click to open the round</span>
                  </>
                )}
              </div>
              {local === null && <div className="notice">The local API didn't send the kill positions. Showing the heatmap, built from aggregated counts.</div>}
            </div>
            <div className="side-col">
              <div className="card spots">
                <h3>Top {G} spots</h3>
                <div className="sub">Nearest callout to the {G} player · share of {killWord} on this map · how many were first kills</div>
                {spots.length === 0 && <div className="dim small">No {killWord} on this map with these filters.</div>}
                {spots.map((z, i) => (
                  <div key={z.zone} className="spot-row">
                    <div className="rank">{String(i + 1).padStart(2, '0')}</div>
                    <div>
                      <div className="name">{z.zone}</div>
                      <div className="toward">
                        {fbOnly ? plural(z.count, 'first kill') : `${plural(z.count, 'kill')} · ${plural(z.fb, 'first kill')}`}
                      </div>
                    </div>
                    <div className="pct">
                      {pctText(mk ? (100 * z.count) / mk : null)}
                      <span className="cnt">{plural(z.count, 'kill')}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </section>
      )}
      {map && <AggressionPanel gun={gun} o={o} map={map} player={player} side={side} fbOnly={fbOnly} whoOf={mainOf} nameOf={nameOf} />}
      <p className="footnote">
        <b>How this is counted:</b> {G} kills = kills where GRID's weapon is the {G} (a few % of GRID kills have no weapon and aren't counted
        for any gun). "First kills only" keeps the {G} kills that were the first kill of the round (first blood). {G} rounds come from every player's
        inventory at the end of the buy phase (there are no "bought" events), so a picked-up or dropped {G} counts for whoever held it then; the
        "first kills only" toggle doesn't change them. Heatmap and spots use where the {G} player stood unless you pick "Victim spot". Pinpoints (one
        line per kill, shooter → victim) are individual GRID events, read from the local database on this computer.
      </p>
    </>
  )
}

/** One marker per kill: where the shot came from, where it hit, a thin line between. */
function Pinpoints({ kills, teamId }: { kills: LocalWeaponKill[]; teamId: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const S = 1000
  const h = hover != null ? kills[hover] : undefined
  const open = (k: LocalWeaponKill) => k.game && navigate(href(teamId, 'matches', [k.series, k.game], { r: k.round }))
  return (
    <>
      <svg className="op-pins" viewBox={`0 0 ${S} ${S}`} preserveAspectRatio="none">
        {kills.map((k, i) => {
          const [x1, y1] = [k.kxy![0] * S, k.kxy![1] * S]
          const [x2, y2] = [k.vxy![0] * S, k.vxy![1] * S]
          const cls = ['op-pin', k.fb ? 'fb' : '', hover === i ? 'hl' : '', hover != null && hover !== i ? 'dim' : ''].join(' ')
          return (
            <g key={i} className={cls} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={() => open(k)}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} className="op-line" />
              <line x1={x1} y1={y1} x2={x2} y2={y2} className="op-hit" />
              <g transform={`translate(${x2} ${y2})`} className="op-victim">
                <circle r={9} className="op-hit" />
                <path d="M-6 -6 L6 6 M6 -6 L-6 6" />
              </g>
              <circle cx={x1} cy={y1} r={k.fb ? 11 : 9} className="op-shooter" />
            </g>
          )
        })}
      </svg>
      {h && (
        <div className={h.kxy![0] > 0.6 ? 'op-tip left' : 'op-tip'} style={{ left: `${h.kxy![0] * 100}%`, top: `${h.kxy![1] * 100}%` }}>
          <div>
            <b>{h.agent ? agentName(h.agent) : h.name}</b> <span className="who-player">({h.name})</span> <span className="dim">killed</span>{' '}
            <b className="warm">{h.vagent ? agentName(h.vagent) : h.vname}</b> <span className="who-player">({h.vname})</span>
          </div>
          <div className="op-tip-grid">
            <span>Round</span>
            <b>{h.round}</b>
            <span>Time</span>
            <b>{clock(h.t)}</b>
            <span>Side</span>
            <b>{SIDE_WORD[h.side]}</b>
            <span>First kill</span>
            <b className={h.fb ? 'accent' : ''}>{h.fb ? 'Yes' : 'No'}</b>
            <span>From → to</span>
            <b>
              {h.kat || '?'} → {h.vat || '?'}
            </b>
          </div>
          <div className="dim small">
            vs {h.opp} · {new Date(h.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            {h.game ? ` · map ${h.game}` : ''}
          </div>
        </div>
      )}
    </>
  )
}
