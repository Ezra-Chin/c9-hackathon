// Weapons tab: pick a gun (Operator, Odin, ...), then who holds it, on which side, how often it gets kills,
// when, and from where. Every gun gets the same page; the list of guns comes from the data (stats.weapons, in the
// order of WEAPONS in pipeline/queries/stats.py), so adding one is a one-line change there.
//
// Filters live in the URL (?gun=odin&player=&side=&fb=1&map=&view=pin|heat&pos=victim; no gun = Operator) and work
// together: player + side + "first kills only" narrow every number on the page; map picks the minimap.
// Numbers come from the count cubes in /api/stats/{team} (aggregates). The Pinpoint view reads every kill with the gun
// from /api/weapons/{gun}/{team} (per-event, local); without it the page shows the heatmap.

import { useEffect, useMemo, useState } from 'react'
import { Dropdown } from '../../components/Dropdown'
import { Heatmap } from '../../components/Heatmap'
import { agentName, loadLocalWeapon, mapName, pctText, weaponName, type LocalWeaponKill, type Side, type StatsFile, type TeamFile, type WeaponBlock, type WeaponPlayer } from '../../lib/data'
import { href, navigate } from '../../lib/state'
import { AgentIcon, AgentWho, Empty, Minimap, SampleWarn, Stat } from '../../components/ui'
import { inSel, patchesParam } from '../../lib/patch'
import { AddToPlaybook } from '../playbook/AddToPlaybook'
import { heatCells, topSpots } from './weaponCube'
import { usePatch } from '../../lib/patchContext'
import { num, ofText, plural, pluralWord } from '../../lib/text'
import { AggressionPanel } from './AggressionPanel'
import { mainAgent } from '../../lib/playerLabel'

type Query = Record<string, string>
const DEFAULT_GUN = 'operator'
const SHORT: Record<string, string> = { operator: 'Op' }

/** A player's most-played agent in the current scope (the naming rule); undefined without agent data. */
const mainAgentOf = (stats: StatsFile, pid: string) => mainAgent(stats.players.find((p) => p.id === pid)?.agents ?? []) ?? undefined
const SIDE_WORD: Record<Side, string> = { defender: 'Defense', attacker: 'Attack' }
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0)
/** Under this many kills with a gun (whole team) the tab lists the kills instead of building style / timing reads. */
const MIN_GUN_KILLS = 5

/** The gun's player list plus every rostered player who held it without a kill (stats.py lists those only from 5
 *  rounds), so the player rows add up to the team's gun rounds. */
function withHolders(o: WeaponBlock, stats: StatsFile): WeaponPlayer[] {
  const held = new Map<string, number>()
  for (const r of o.cube.held) if (r[1]) held.set(r[1], (held.get(r[1]) ?? 0) + r[4])
  const extra = [...held]
    .filter(([pid, n]) => n > 0 && !o.players.some((p) => p.id === pid))
    .map(([pid, n]): WeaponPlayer => {
      const sp = stats.players.find((p) => p.id === pid)
      return { id: pid, name: sp?.name ?? '?', kills: 0, agents: {}, first_bloods: 0, by_side: { attacker: 0, defender: 0 }, held_rounds: n, rounds: sp?.rounds ?? 0, held_pct: null }
    })
  return [...o.players, ...extra]
}

/** "97 Operator rounds of 961". Kills with a gun the player never held at the end of the buy phase (picked up
 *  mid-round) have no gun rounds to count: "picked up" instead of "0 Odin rounds". */
function GunRounds({ G, held, rounds, kills }: { G: string; held: number; rounds: number; kills: number }) {
  if (!held && kills) return <span className="op-c-r dim">picked up</span>
  return (
    <span className="op-c-r">
      <b>{num(held)}</b> {pluralWord(held, `${G} round`)} <span className="dim small">of {num(rounds)}</span>
    </span>
  )
}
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
            <button key={g} className={g === gun ? 'on' : ''} aria-pressed={g === gun} onClick={() => pick(g)} title={plural(weapons[g].kills, `${weaponName(g)} kill`)}>
              {weaponName(g)} <span className="seg-n">{weapons[g].kills}</span>
            </button>
          ))}
        </div>
      </div>
      {o.kills === 0 && withHolders(o, stats).length === 0 ? (
        <Empty title={`${team.team.name} doesn't use the ${G}`}>
          No {G} kills in {plural(stats.sample.maps, 'map')} ({plural(rounds, 'round')}).
        </Empty>
      ) : o.kills < MIN_GUN_KILLS ? (
        <FewKills key={gun} team={team} stats={stats} gun={gun} o={o} />
      ) : (
        <WeaponView key={gun} team={team} stats={stats} gun={gun} o={o} query={query} />
      )}
    </>
  )
}

function WeaponView({ team, stats, gun, o, query }: { team: TeamFile; stats: StatsFile; gun: string; o: WeaponBlock; query: Query }) {
  const cube = o.cube
  const G = weaponName(gun)
  const g = SHORT[gun] ?? G // short name in running text: "Op held in 12 of 40 rounds"
  const heldOnWord = SHORT[gun] ? `${SHORT[gun]} on` : 'Held on' // stat labels, as on the report: "Op on defense", "Held on defense"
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
  const killOne = fbOnly ? 'first kill' : `${G} kill` // plural(n, killOne): "1 Operator kill", "3 first kills"
  const killWord = pluralWord(2, killOne)
  const sample = `${plural(firstKills, 'first kill')} of ${plural(opKills, `${G} kill`)}`
  const bySide = (s: Side) => sum(rows, (r) => (r[2] === s ? r[5] : 0))
  // rounds + rounds holding the gun: the team's ('' rows) or one player's; side filter applies, "first kills only" can't
  const held = cube.held.filter((r) => r[1] === player && onSide(r[2]))
  const heldOn = (s: Side, map?: string) => {
    const hs = held.filter((r) => r[2] === s && (!map || r[0] === map))
    return { rounds: sum(hs, (r) => r[3]), op: sum(hs, (r) => r[4]) }
  }
  const opRounds = sum(held, (r) => r[4])
  // the naming rule (lib/playerLabel.ts): every player list / read names a player by their most-played agent, whatever
  // agent they had this gun on; only a single kill row shows the agent actually used
  const agentOf = (pid: string) => mainAgentOf(stats, pid)
  const roster = withHolders(o, stats)
  const nameOf = (pid: string) => roster.find((p) => p.id === pid)?.name ?? '?'

  const players = roster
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

  // the team's gun rounds count a round once; two holders in one round count once per player, so the rows can add
  // up to more than the team total: say by how much
  const doubled = sum(players, (p) => p.fOp) - sum(cube.held.filter((r) => r[1] === '' && onSide(r[2])), (r) => r[4])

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
  const roundTip = `${/^[AEIOU]/.test(G) ? 'An' : 'A'} ${G} round = a player held the ${G} when the buy phase ended.`

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{G} profile · {team.team.name}</div>
          <h1>Who holds the {G}, and where it hits</h1>
          <p className="lede">
            {note && <b className="patch-note">{note}: </b>}
            {plural(stats.sample.maps, 'map')}, {plural(rounds, 'round')}
            <span className="info-tip" tabIndex={0} title={roundTip} aria-label={roundTip}>
              i
            </span>
          </p>
        </div>
      </div>

      <section className="card filters op-filters">
        <div>
          <div className="filter-label">PLAYER</div>
          <Dropdown
            aria-label="Player"
            value={player}
            onChange={(v) => set({ player: v })}
            options={[
              { value: '', label: 'Whole team' },
              ...roster.map((p) => {
                const ag = agentOf(p.id)
                return {
                  value: p.id,
                  label: ag ? agentName(ag) : p.name,
                  sub: `${ag ? `(${p.name}) · ` : ''}${plural(p.kills, `${G} kill`)}`,
                  icon: ag ? <AgentIcon agent={ag} size={22} /> : undefined,
                }
              }),
            ]}
          />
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
        {fbOnly && (
          <div className="op-sample">
            <span className="filter-label">SAMPLE{scope && ` · ${scope.toUpperCase()}`}</span>
            <b>{sample}</b>
          </div>
        )}
      </section>

      {/* labels fit one line at 1280 for every gun: "Op on defense" (the Op's short name) or "Held on defense" */}
      <section className="stats">
        <Stat k={fbOnly ? 'First kills' : `${G} kills`} v={num(kills)} sub={`${num(bySide('defender'))} on defense · ${num(bySide('attacker'))} on attack`} tone="accent" />
        {fbOnly ? (
          <Stat k={`${G} kills`} v={num(opKills)} sub={opKills ? `${pctText((100 * firstKills) / opKills)} first kills` : `no ${G} kills`} />
        ) : (
          <Stat k="First kills" v={num(firstKills)} sub={opKills ? `${pctText((100 * firstKills) / opKills)} of ${plural(opKills, `${G} kill`)}` : `no ${G} kills`} />
        )}
        <Stat k={`${heldOnWord} defense`} v={pctText(def.rounds ? (100 * def.op) / def.rounds : null)} sub={side === 'attacker' ? 'side filter: attack' : `${ofText(def.op, def.rounds, 'defense round')}${player ? ` (${nameOf(player)})` : ''}`} />
        <Stat k={`${heldOnWord} attack`} v={pctText(atk.rounds ? (100 * atk.op) / atk.rounds : null)} sub={side === 'defender' ? 'side filter: defense' : `${ofText(atk.op, atk.rounds, 'attack round')}${player ? ` (${nameOf(player)})` : ''}`} />
        <Stat
          k={fbOnly ? 'First kill rate' : 'Kill rate'} /* per round holding the gun: the sub says so */
          v={opRounds ? (kills / opRounds).toFixed(2) : '–'}
          sub={`${plural(kills, fbOnly ? 'first kill' : 'kill')} in ${plural(opRounds, `${G} round`)}`}
        />
      </section>

      <section className="section">
        <div className="card list-card op-players">
          <h2>
            {G} players{side && <span className="dim small"> · {SIDE_WORD[side].toLowerCase()}</span>}
          </h2>
          {players.map((p) => (
            <div key={p.id} className={player && p.id !== player ? 'roster-row faded' : 'roster-row'}>
              <a href={href(id, 'players', [p.id])}>
                <AgentWho agent={agentOf(p.id)} player={p.name} />
              </a>
              <div className="op-nums op-cols">
                {fbOnly ? (
                  <span className="op-c-k">
                    <b>{num(p.fb)}</b> {pluralWord(p.fb, 'first kill')} <span className="dim small">of {num(p.all)}</span>
                  </span>
                ) : (
                  <>
                    <span className="op-c-k">
                      <b>{num(p.all)}</b> {pluralWord(p.all, 'kill')}
                    </span>
                    <span className="op-c-f">
                      <b>{num(p.fb)}</b> first
                    </span>
                  </>
                )}
                <GunRounds G={G} held={p.fOp} rounds={p.fRounds} kills={fbOnly ? p.fb : p.all} />
                <span className="op-c-s dim small">
                  DEF {p.def} · ATK {p.atk}
                </span>
              </div>
            </div>
          ))}
          {doubled > 0 && (
            <div className="roster-row op-doubled">
              <span className="dim">Two players on the {G} in the same round</span>
              <span className="op-nums">
                <span>
                  <b>{num(doubled)}</b> {pluralWord(doubled, 'round')}
                </span>
              </span>
            </div>
          )}
        </div>
      </section>

      {map && (
        <section className="section">
          <div className="section-head">
            <h2>Where the {G} kills come from</h2>
            <Dropdown
              aria-label="Map"
              value={map}
              onChange={(v) => set({ map: v })}
              options={maps.map((k) => {
                const h = mapHeld(k)
                return { value: k, label: mapName(k), sub: `· ${plural(mapKills(k), killOne)} · ${g} held in ${pctText(h.rounds ? (100 * h.op) / h.rounds : null)} of rounds` }
              })}
            />
          </div>
          <section className="body">
            <div className="card map-card">
              <div className="map-head op-map-head">
                <h2>
                  {mapName(map)}: {G} {fbOnly ? 'first kills' : 'kills'}
                </h2>
                <span className="op-map-meta">
                  {fbOnly ? `${plural(mk, 'first kill')} of ${plural(mapAll(map), `${G} kill`)}` : plural(mk, `${G} kill`)} · {g} held in {ofText(mh.op, mh.rounds, 'round')}
                  {mk < 10 && <SampleWarn>few kills</SampleWarn>}
                  <AddToPlaybook
                    teamId={id}
                    map={map}
                    evidence={{
                      type: 'weapons',
                      title: `${G}${player ? ` (${nameOf(player)})` : ''} ${fbOnly ? 'first kills' : 'kills'} on ${mapName(map)}${side ? `, ${SIDE_WORD[side].toLowerCase()}` : ''}`,
                      stat:
                        `${plural(mk, killOne)} on ${mapName(map)}` +
                        (spots[0] && mk ? `; top spot ${spots[0].zone} (${pctText((100 * spots[0].count) / mk)})` : '') +
                        `; ${G} held in ${pctText(mh.rounds ? (100 * mh.op) / mh.rounds : null)} of rounds`,
                      sample: `${note ? `${note}: ` : ''}${plural(mk, killOne)}, ${G} in ${ofText(mh.op, mh.rounds, 'round')} on ${mapName(map)} (all maps: ${sample})`,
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
                    More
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
                    <span className="dim">{plural(pins.length, 'kill')}</span>
                  </>
                )}
              </div>
              {local === null && <div className="notice">The local API didn't send the kill positions. Showing the heatmap, built from aggregated counts.</div>}
            </div>
            <div className="side-col">
              <div className="card spots op-spots">
                <h3>Top {G} spots</h3>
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
                    <div className="pct">{pctText(mk ? (100 * z.count) / mk : null)}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </section>
      )}
      {map && <AggressionPanel gun={gun} o={o} map={map} player={player} side={side} fbOnly={fbOnly} whoOf={agentOf} nameOf={nameOf} />}
    </>
  )
}

/** A gun with only a few kills: who held it and each kill, no filters or style / timing reads. */
function FewKills({ team, stats, gun, o }: { team: TeamFile; stats: StatsFile; gun: string; o: WeaponBlock }) {
  const G = weaponName(gun)
  const id = team.team.id
  const [local, setLocal] = useState<LocalWeaponKill[] | null | undefined>(undefined)
  const { sel, note } = usePatch()
  useEffect(() => {
    loadLocalWeapon(gun, id).then(setLocal)
  }, [gun, id])
  const roster = withHolders(o, stats)
  const rows = roster
    .map((p) => {
      const pk = o.cube.kills.filter((r) => r[1] === p.id)
      const ph = o.cube.held.filter((r) => r[1] === p.id)
      return { ...p, all: sum(pk, (r) => r[5]), fb: sum(pk, (r) => (r[3] ? r[5] : 0)), held: sum(ph, (r) => r[4]), played: sum(ph, (r) => r[3]) }
    })
    .sort((a, b) => b.all - a.all || b.held - a.held)
  const agentOf = (pid: string) => mainAgentOf(stats, pid) // grouped rows too; only the single kill rows show the agent used
  const kills = (local ?? []).filter((k) => inSel(sel, k.patch)).sort((a, b) => b.date.localeCompare(a.date) || b.round - a.round)
  // without the local API: the same kills, grouped from the count cube
  const grouped = new Map<string, { p: string; map: string; side: Side; n: number; fb: number }>()
  for (const [mk, pid, s, fb, , n] of o.cube.kills) {
    const key = `${pid}|${mk}|${s}`
    const g = grouped.get(key) ?? { p: pid, map: mk, side: s, n: 0, fb: 0 }
    grouped.set(key, { ...g, n: g.n + n, fb: g.fb + (fb ? n : 0) })
  }
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{G} profile · {team.team.name}</div>
          <h1>Who holds the {G}</h1>
          <p className="lede">
            {note && <b className="patch-note">{note}: </b>}
            {plural(o.kills, `${G} kill`)} in {plural(stats.sample.maps, 'map')} <SampleWarn>few kills</SampleWarn>
          </p>
        </div>
      </div>
      <section className="section">
        <div className="card list-card op-players">
          <h2>{G} players</h2>
          {rows.map((p) => (
            <div key={p.id} className="roster-row">
              <a href={href(id, 'players', [p.id])}>
                <AgentWho agent={agentOf(p.id)} player={p.name} />
              </a>
              <div className="op-nums op-cols">
                <span className="op-c-k">
                  <b>{num(p.all)}</b> {pluralWord(p.all, 'kill')}
                </span>
                <GunRounds G={G} held={p.held} rounds={p.played} kills={p.all} />
              </div>
            </div>
          ))}
        </div>
      </section>
      {o.kills > 0 && (
        <section className="section">
          <div className="card list-card op-players">
            <h2>{G} kills</h2>
            {local === undefined && <div className="dim small">Loading the kills…</div>}
            {local
              ? kills.map((k, i) => (
                  <a key={i} className="roster-row few-kill" href={k.game ? href(id, 'matches', [k.series, String(k.game)], { r: String(k.round) }) : undefined}>
                    <span>
                      <AgentWho agent={k.agent ?? undefined} player={k.name} size={22} /> <span className="dim">killed</span>{' '}
                      <AgentWho agent={k.vagent ?? undefined} player={k.vname} size={22} />
                    </span>
                    <span className="op-nums">
                      <span>
                        {mapName(k.map)} · {SIDE_WORD[k.side].toLowerCase()} · round {k.round}
                        {k.fb && <b className="accent"> · first kill</b>}
                      </span>
                      <span className="dim">
                        vs {k.opp} · {new Date(k.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>
                    </span>
                  </a>
                ))
              : local === null &&
                [...grouped.values()].map((g) => (
                  <div key={`${g.p}|${g.map}|${g.side}`} className="roster-row">
                    <AgentWho agent={agentOf(g.p)} player={roster.find((p) => p.id === g.p)?.name ?? '?'} size={22} />
                    <span className="op-nums">
                      <span>
                        {plural(g.n, 'kill')} on {mapName(g.map)} · {SIDE_WORD[g.side].toLowerCase()}
                        {g.fb > 0 && <b className="accent"> · {plural(g.fb, 'first kill')}</b>}
                      </span>
                    </span>
                  </div>
                ))}
          </div>
        </section>
      )}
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
