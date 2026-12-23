// Match Utility: every ability cast in ONE game (all rounds) for one team, on the minimap.
// Per-event data from the local API (same as the Match Viewer).

import { useMemo, useState } from 'react'
import { AGENTS, MAPS } from '../../lib/data'
import { CalloutLabels } from '../../components/CalloutLabels'
import { ROUND_TYPE_LABEL, type RoundTypeFilter } from '../../lib/economy'
import { RoundTypeSeg } from '../../components/RoundTypeSeg'
import { Heatmap } from '../../components/Heatmap'
import { href } from '../../lib/state'
import { SampleWarn } from '../../components/ui'
import { plural, pluralWord } from '../../lib/text'
import { agentColor } from './agents'
import type { Cast, GameFile } from './types'

type SideF = 'all' | 'attacker' | 'defender'
type Phase = 'all' | 'setup' | 'later'
const SETUP_S = 15 // same "setup" window as the Utility tab: buy phase or first 15 s
const BINS = 40

interface Row extends Cast {
  round: number
  side: 'attacker' | 'defender' | null
  rt: RoundTypeFilter | null
  bonus: boolean
}

export function MatchUtility({ game, teamId }: { game: GameFile; teamId: string }) {
  const [team, setTeam] = useState(game.teams.some((t) => t.id === teamId) ? teamId : game.teams[0].id)
  const [side, setSide] = useState<SideF>('all')
  const [phase, setPhase] = useState<Phase>('all')
  const [roundType, setRoundType] = useState<RoundTypeFilter>('all')
  const [players, setPlayers] = useState<Set<string>>(new Set()) // empty = everyone
  const [ability, setAbility] = useState('')
  const last = game.rounds[game.rounds.length - 1]?.n ?? 1
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(last)
  const [view, setView] = useState<'dots' | 'heatmap'>('dots')
  // round presets; the number boxes next to them pick any other range
  const halves = [
    { label: 'All', from: 1, to: last },
    ...(last > 12 ? [{ label: '1st half', from: 1, to: 12 }, { label: '2nd half', from: 13, to: Math.min(24, last) }] : []),
    ...(last > 24 ? [{ label: 'Overtime', from: 25, to: last }] : []),
  ]
  const [hover, setHover] = useState<string | null>(null)

  const teamPlayers = Object.entries(game.players)
    .filter(([, p]) => p.team === team)
    .sort((a, b) => a[1].agentName.localeCompare(b[1].agentName))

  const hasEconomy = game.rounds.some((r) => r.economy)
  // the caster's team's round type (pistol / eco / force / full buy); Bonus = its round 3 / 15 after winning
  // pistol + conversion (economy.bonus from the API, on top of the type)
  const isType = (r: (typeof game.rounds)[number], rt: RoundTypeFilter) =>
    rt === 'all' || (rt === 'bonus' ? !!r.economy?.[team]?.bonus : r.economy?.[team]?.type === rt)
  const inRange = (r: (typeof game.rounds)[number]) => r.n >= from && r.n <= to && (side === 'all' || r.sides[team] === side)

  // every cast of this team in the round range + side + timing (before the round type / agent / ability filter)
  const pre: Row[] = useMemo(() => {
    const out: Row[] = []
    for (const r of game.rounds) {
      if (r.n < from || r.n > to) continue
      const s = r.sides[team]
      if (side !== 'all' && s !== side) continue
      for (const c of r.casts) {
        if (game.players[c.p]?.team !== team) continue
        if (phase === 'setup' && c.t > SETUP_S) continue
        if (phase === 'later' && c.t <= SETUP_S) continue
        out.push({ ...c, round: r.n, side: s, rt: r.economy?.[team]?.type ?? null, bonus: !!r.economy?.[team]?.bonus })
      }
    }
    return out
  }, [game, team, side, phase, from, to])
  const base = useMemo(() => (roundType === 'all' ? pre : pre.filter((c) => (roundType === 'bonus' ? c.bonus : c.rt === roundType))), [pre, roundType])

  const byPlayer = useMemo(() => base.filter((c) => players.size === 0 || players.has(c.p)), [base, players])
  const abilities = countBy(byPlayer, (c) => `${c.p}|${c.ab}`)
  const shown = useMemo(() => byPlayer.filter((c) => !ability || `${c.p}|${c.ab}` === ability), [byPlayer, ability])
  const roundsOfType = (rt: RoundTypeFilter) => game.rounds.filter((r) => inRange(r) && isType(r, rt)).length
  const rounds = roundsOfType(roundType)

  // top spots: same player + ability + nearest callout
  const spots = [...groupBy(shown, (c) => `${c.p}|${c.ab}|${c.at}`).entries()]
    .map(([key, cs]) => ({ key, c: cs[0], count: cs.length, rounds: new Set(cs.map((x) => x.round)).size }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)

  const mapKey = game.map.name.toLowerCase()
  const mapRef = MAPS[mapKey]
  const heat = useMemo(() => {
    const cells = new Map<string, number>()
    for (const c of shown) {
      const [x, y] = c.xy
      if (x < 0 || x >= 1 || y < 0 || y >= 1) continue
      const k = `${Math.floor(x * BINS)},${Math.floor(y * BINS)}`
      cells.set(k, (cells.get(k) ?? 0) + 1)
    }
    return [...cells.entries()].map(([k, n]) => [...k.split(',').map(Number), n] as [number, number, number])
  }, [shown])

  // "across all games": one agent picked -> that agent; else this team's sentinel, else controller
  const picked = players.size === 1 ? game.players[[...players][0]] : null
  const fallback = teamPlayers.map(([, p]) => p).sort((a, b) => roleRank(a.agent) - roleRank(b.agent))[0]
  const acrossAgent = (picked ?? fallback)?.agent
  const acrossName = (picked ?? fallback)?.agentName
  const isUs = team === teamId

  const togglePlayer = (pid: string) => {
    const next = new Set(players)
    if (next.has(pid)) next.delete(pid)
    else next.add(pid)
    setPlayers(next)
    setAbility('')
  }

  return (
    <div className="mu">
      <section className="card filters mu-filters">
        <div>
          <div className="filter-label">TEAM</div>
          <div className="seg">
            {[...game.teams].sort((a) => (a.id === teamId ? -1 : 1)).map((t) => (
              <button key={t.id} className={t.id === team ? 'on' : ''} onClick={() => (setTeam(t.id), setPlayers(new Set()), setAbility(''))}>
                {t.name}
                {t.id !== teamId && ' (opponent)'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="filter-label">SIDE</div>
          <div className="seg">
            {(['all', 'defender', 'attacker'] as SideF[]).map((s) => (
              <button key={s} className={side === s ? 'on' : ''} onClick={() => setSide(s)}>
                {s === 'all' ? 'Both' : s === 'defender' ? 'Defense' : 'Attack'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="filter-label">TIMING</div>
          <div className="seg">
            {(['all', 'setup', 'later'] as Phase[]).map((p) => (
              <button key={p} className={phase === p ? 'on' : ''} onClick={() => setPhase(p)} title={p === 'setup' ? `buy phase or first ${SETUP_S} s` : undefined}>
                {p === 'all' ? 'All' : p === 'setup' ? 'Setup' : 'Mid-round'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="filter-label">ROUND TYPE</div>
          {hasEconomy ? (
            <RoundTypeSeg value={roundType} onChange={setRoundType} count={roundsOfType} bonus />
          ) : (
            <div className="dim small">no buy-phase data for this map</div>
          )}
        </div>
        <div>
          <div className="filter-label">ROUNDS</div>
          <div className="mu-range">
            <div className="seg">
              {halves.map((h) => (
                <button key={h.label} className={from === h.from && to === h.to ? 'on' : ''} aria-pressed={from === h.from && to === h.to} onClick={() => (setFrom(h.from), setTo(h.to))}>
                  {h.label}
                </button>
              ))}
            </div>
            <input type="number" aria-label="From round" min={1} max={to} value={from} onChange={(e) => setFrom(clamp(Number(e.target.value), 1, to))} />
            <span>to</span>
            <input type="number" aria-label="To round" min={from} max={last} value={to} onChange={(e) => setTo(clamp(Number(e.target.value), from, last))} />
          </div>
        </div>
        <div>
          <div className="filter-label">VIEW</div>
          <div className="seg">
            <button className={view === 'dots' ? 'on' : ''} onClick={() => setView('dots')}>
              Dots
            </button>
            <button className={view === 'heatmap' ? 'on' : ''} onClick={() => setView('heatmap')}>
              Heatmap
            </button>
          </div>
        </div>
        <div className="span-all">
          <div className="filter-label">AGENTS</div>
          <div className="mu-chips">
            <button className={`mu-chip ${players.size === 0 ? 'on' : ''}`} aria-pressed={players.size === 0} onClick={() => (setPlayers(new Set()), setAbility(''))}>
              All agents <span className="mu-n">{base.length}</span>
            </button>
            {teamPlayers.map(([pid, p]) => {
              const n = base.filter((c) => c.p === pid).length
              const on = players.has(pid)
              return (
                <button key={pid} className={`mu-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => togglePlayer(pid)}>
                  <i style={{ background: agentColor(p.agent) }} />
                  <b style={on ? undefined : { color: agentColor(p.agent) }}>{p.agentName}</b> <span className="who-player">({p.name})</span>
                  <span className="mu-n">{n}</span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="span-all">
          <div className="filter-label">ABILITY</div>
          <div className="mu-chips">
            <button className={`mu-chip ${ability === '' ? 'on' : ''}`} aria-pressed={ability === ''} onClick={() => setAbility('')}>
              All abilities <span className="mu-n">{byPlayer.length}</span>
            </button>
            {abilities.slice(0, 16).map(([key, n]) => {
              const [pid, ab] = key.split('|')
              const p = game.players[pid]
              return (
                <button key={key} className={`mu-chip ${ability === key ? 'on' : ''}`} aria-pressed={ability === key} onClick={() => setAbility(ability === key ? '' : key)}>
                  <i style={{ background: agentColor(p?.agent ?? '') }} />
                  {p?.agentName} · {game.abilityNames[ab] ?? ab}
                  <span className="mu-n">{n}</span>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      <section className="body">
        <div className="card map-card">
          <div className="map-head">
            <h2>
              {game.teams.find((t) => t.id === team)?.name} utility · {game.map.name}
            </h2>
            <span>
              {roundType !== 'all' && `${ROUND_TYPE_LABEL[roundType]}: `}
              {plural(shown.length, 'cast')} · {plural(rounds, 'round')}
              {rounds < 5 && <SampleWarn>few rounds</SampleWarn>}
            </span>
          </div>
          <div className="minimap">
            {mapRef && <img className="base" src={mapRef.minimap} alt={`${game.map.name} minimap`} />}
            {view === 'heatmap' && <Heatmap bins={BINS} cells={heat} />}
            {mapRef && <CalloutLabels callouts={mapRef.callouts} />}
            {view === 'dots' &&
              shown.map((c, i) => {
                const key = `${c.p}|${c.ab}|${c.at}`
                return (
                  <div
                    key={i}
                    className={`mu-dot ${hover && hover !== key ? 'faded' : ''} ${hover === key ? 'hl' : ''}`}
                    style={{ left: `${c.xy[0] * 100}%`, top: `${c.xy[1] * 100}%`, background: agentColor(game.players[c.p]?.agent ?? '') }}
                    title={`R${c.round} ${game.players[c.p]?.agentName} (${game.players[c.p]?.name}) · ${game.abilityNames[c.ab] ?? c.ab} · ${c.at}`}
                  />
                )
              })}
          </div>
          {view === 'heatmap' && (
            <div className="map-legend">
              <span>
                Fewer<span className="ramp" />More casts
              </span>
            </div>
          )}
        </div>

        <div className="side-col">
          <a className="card read across" href={href(teamId, 'utility', [], { map: mapKey, agent: isUs ? acrossAgent : undefined })}>
            <h3>
              See {isUs && acrossName ? `${acrossName} on ` : ''}
              {game.map.name} across all games →
            </h3>
          </a>
          <div className="card spots">
            <h3>Top spots in this game</h3>
            {spots.length === 0 && <div className="dim small">No casts with these filters.</div>}
            {spots.map((sp, i) => {
              const p = game.players[sp.c.p]
              return (
                <div key={sp.key} className="spot-row" onMouseEnter={() => setHover(sp.key)} onMouseLeave={() => setHover(null)}>
                  <div className="rank">{String(i + 1).padStart(2, '0')}</div>
                  <div>
                    <div className="name">
                      <span style={{ color: agentColor(p?.agent ?? '') }}>{p?.agentName}</span> <span className="who-player">({p?.name})</span> ·{' '}
                      {game.abilityNames[sp.c.ab] ?? sp.c.ab}
                    </div>
                    <div className="toward">
                      at {sp.c.at} · {plural(sp.rounds, 'round')}
                    </div>
                  </div>
                  <div className="pct">
                    {sp.count}
                    <span className="cnt">{pluralWord(sp.count, 'cast')}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>
    </div>
  )
}

const roleRank = (agent: string) => ({ Sentinel: 0, Controller: 1, Initiator: 2, Duelist: 3 })[AGENTS[agent]?.role ?? 'Duelist'] ?? 4
const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo)

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of xs) {
    const k = key(x)
    const list = m.get(k)
    if (list) list.push(x)
    else m.set(k, [x])
  }
  return m
}

function countBy<T>(xs: T[], key: (x: T) => string): [string, number][] {
  return [...groupBy(xs, key).entries()].map(([k, v]) => [k, v.length] as [string, number]).sort((a, b) => b[1] - a[1])
}
