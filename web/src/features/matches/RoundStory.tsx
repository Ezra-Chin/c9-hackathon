import { useEffect, useRef, type ReactNode } from 'react'
import { teamColor, THEM, US } from './agents'
import { AgentIcon } from '../../components/ui'
import { pressable } from '../../components/pressable'
import { Who } from './Who'
import { weaponName } from './weapons'
import { plural } from '../../lib/text'
import { sameSel, type Selection } from './selection'
import { clock, titleCase, type Cast, type GameFile, type Round } from './types'

interface Item {
  key: string
  t: number
  sel: Selection | null
  also?: Selection[] // a collapsed line stands for several casts
  dot: string // color of the bullet
  shape: 'circle' | 'diamond' | 'square'
  text: ReactNode
  sub?: string
  badge?: string
}

const WIN_TYPE: Record<string, string> = {
  opponentEliminated: 'eliminated the other team',
  bombExploded: 'spike exploded',
  bombDefused: 'spike defused',
  timeExpired: 'time ran out',
  teamEliminated: 'eliminated the other team',
}

/** The round, as a list of things that happened, in order. */
function roundItems(game: GameFile, r: Round, us: string, hidden: Set<string>): Item[] {
  const pl = (id: string) => game.players[id]
  const who = (id: string) => <Who game={game} id={id} us={us} />
  const items: Item[] = []
  const fcUtil = new Set(r.firstContact?.utility ?? [])

  // Buy phase: one line per agent + ability ("Neon used High Gear ×7"); re-placed and toggled abilities
  // otherwise fill the top of the story with near-identical lines. Each cast keeps its own dot on the map.
  const buyGroups = new Map<string, Cast[]>()
  for (const c of r.casts) {
    if (hidden.has(c.p) || c.t >= 0) continue
    const k = `${c.p}|${c.ab}`
    buyGroups.set(k, [...(buyGroups.get(k) ?? []), c])
  }
  const castItem = (cs: Cast[]): Item => {
    const c = cs[cs.length - 1] // the last one is the one that stays
    const p = pl(c.p)
    const spots = [...new Set(cs.map((x) => x.at).filter(Boolean))]
    return {
      key: `c${c.id}`,
      t: c.t,
      sel: { kind: 'cast', round: r.n, id: c.id },
      also: cs.map((x) => ({ kind: 'cast', round: r.n, id: x.id })),
      dot: teamColor(p?.team, us),
      shape: p?.team === us ? 'circle' : 'diamond',
      text: (
        <>
          {who(c.p)} used {game.abilityNames[c.ab] ?? titleCase(c.ab)}
          {cs.length > 1 && <span className="mv-times">×{cs.length}</span>}
        </>
      ),
      sub: spots.length ? `from ${spots.slice(0, 2).join(', ')}${spots.length > 2 ? ` +${spots.length - 2}` : ''}` : undefined,
      badge: cs.some((x) => fcUtil.has(x.id)) ? 'before 1st kill' : undefined,
    }
  }
  for (const cs of buyGroups.values()) items.push(castItem(cs))
  for (const c of r.casts) {
    if (hidden.has(c.p) || c.t < 0) continue
    items.push(castItem([c]))
  }
  if (r.firstDamage) {
    const d = r.firstDamage
    items.push({
      key: 'dmg',
      t: d.t,
      sel: { kind: 'damage', round: r.n },
      dot: '#ffd23c',
      shape: 'square',
      text: (
        <>
          First damage: {who(d.a)} hit {who(d.v)} for {d.amt} <span className="mv-dim">({weaponName(d.src)})</span>
        </>
      ),
      sub: d.at ? `at ${d.at}` : undefined,
      badge: 'first contact',
    })
  }
  r.kills.forEach((k, i) => {
    items.push({
      key: `k${i}`,
      t: k.t,
      sel: { kind: 'kill', round: r.n, idx: i },
      dot: pl(k.k)?.team === us ? US : THEM,
      shape: 'square',
      text: (
        <>
          {who(k.k)} killed {who(k.v)} <span className="mv-dim">({weaponName(k.w)})</span>
        </>
      ),
      sub: k.at ? `at ${k.at}` : undefined,
      badge: i === 0 ? 'first blood' : undefined,
    })
  })
  r.spike.forEach((s, i) => {
    const verb = s.type === 'plant' ? 'planted the spike' : s.type === 'defuse' ? 'defused the spike' : 'Spike exploded'
    items.push({
      key: `s${i}`,
      t: s.t,
      sel: { kind: 'spike', round: r.n, idx: i },
      dot: s.type === 'plant' ? '#ff9a3c' : s.type === 'defuse' ? '#52e6b6' : '#ff3c2a',
      shape: 'diamond',
      text: s.type === 'explode' ? <>{verb}</> : <>{who(s.p)} {verb}</>,
      sub: s.at ? `at ${s.at}` : undefined,
    })
  })
  const winner = game.teams.find((t) => t.id === r.winner)
  items.push({
    key: 'end',
    t: r.length,
    sel: null,
    dot: r.winner === us ? US : THEM,
    shape: 'square',
    text: winner ? (
      <>
        <b style={{ color: r.winner === us ? US : THEM }}>{winner.name}</b> win the round
      </>
    ) : (
      <>Round result missing in the data</>
    ),
    sub: r.winType ? WIN_TYPE[r.winType] ?? titleCase(r.winType) : undefined,
  })
  // stable chronological order; the result always last
  return items.sort((a, b) => (a.key === 'end' ? 1 : b.key === 'end' ? -1 : a.t - b.t))
}

export function RoundStory({
  game,
  round,
  us,
  hidden,
  time,
  selected,
  onSelect,
}: {
  game: GameFile
  round: Round
  us: string
  hidden: Set<string>
  time: number
  selected: Selection | null
  onSelect: (s: Selection) => void
}) {
  const items = roundItems(game, round, us, hidden)
  const list = useRef<HTMLOListElement>(null)
  // keep the selected line in view when it was picked on the map
  useEffect(() => {
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    list.current?.querySelector('li.on')?.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' })
  }, [selected])
  return (
    <ol className="mv-story" ref={list}>
      {items.map((it) => {
        const on = (it.also ?? (it.sel ? [it.sel] : [])).some((x) => sameSel(selected, x))
        return (
          <li
            key={it.key}
            className={`${it.t > time ? 'later' : ''} ${on ? 'on' : ''} ${it.sel ? 'click' : ''} ${it.key === 'end' ? 'end' : ''}`}
            {...(it.sel ? pressable(() => onSelect(it.sel!)) : {})}
          >
            <span className="mv-t">{clock(it.t)}</span>
            <span className={`mv-bullet ${it.shape}`} style={{ background: it.dot }} />
            <span className="mv-txt">
              {it.text}
              {it.badge && <em className="mv-badge">{it.badge}</em>}
              {it.sub && <small>{it.sub}</small>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** "All rounds" mode: one line per round with its first contact. */
export function FirstContactList({
  game,
  us,
  scouted,
  selected,
  onSelect,
  onOpen,
}: {
  game: GameFile
  us: string // point of view: whose first kills / rounds won
  scouted: string // colors: scouted team blue, opponent red
  selected: Selection | null
  onSelect: (s: Selection) => void
  onOpen: (n: number) => void
}) {
  const won = game.rounds.filter((r) => r.firstContact?.winner === us).length
  const withFc = game.rounds.filter((r) => r.firstContact).length
  const usName = game.teams.find((t) => t.id === us)?.name
  const fkWins = game.rounds.filter((r) => r.firstContact && r.firstContact.winner === r.winner).length
  return (
    <>
      <p className="mv-fc-sum">
        <b style={{ color: teamColor(us, scouted) }}>{usName}</b> got the first kill in <b>{won}</b> of {withFc} rounds. The team with the first kill won
        the round {fkWins === 1 ? 'once' : `${fkWins} times`} ({withFc ? Math.round((100 * fkWins) / withFc) : 0}%).
      </p>
      <ol className="mv-story">
        {game.rounds.map((r) => {
          const fc = r.firstContact
          const k = fc ? r.kills[fc.kill] : null
          const sel: Selection = { kind: 'kill', round: r.n, idx: fc?.kill ?? 0 }
          const side = r.sides[us] === 'attacker' ? 'ATK' : 'DEF'
          return (
            <li key={r.n} className={`click ${sameSel(selected, sel) ? 'on' : ''}`} {...(k ? pressable(() => onSelect(sel)) : {})}>
              <span className="mv-t">R{r.n}</span>
              <span className="mv-bullet square" style={{ background: fc ? teamColor(fc.winner, scouted) : '#46464c' }} />
              <span className="mv-txt">
                {k ? (
                  <>
                    <Who game={game} id={k.k} us={scouted} /> killed <Who game={game} id={k.v} us={scouted} />{' '}
                    <span className="mv-dim">({weaponName(k.w)})</span>
                  </>
                ) : (
                  <span className="mv-dim">no kills this round</span>
                )}
                <small>
                  {side} · {k ? `${clock(k.t)} · ${k.at}` : ''} · round {r.winner === us ? 'won' : 'lost'}
                </small>
              </span>
              <button
                className="mv-open"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpen(r.n)
                }}
              >
                open →
              </button>
            </li>
          )
        })}
      </ol>
    </>
  )
}

/** The little card that explains whatever is selected on the map. */
export function Details({ game, sel, us }: { game: GameFile; sel: Selection | null; us: string }) {
  if (!sel) return null
  const r = game.rounds.find((x) => x.n === sel.round)
  if (!r) return null
  const pl = (id: string) => game.players[id]
  const name = (id: string) => <Who game={game} id={id} us={us} />
  const rows: [string, ReactNode][] = []
  let title: ReactNode = ''
  let sub: ReactNode = null
  if (sel.kind === 'cast') {
    const c = r.casts[sel.id]
    if (!c) return null
    const p = pl(c.p)
    title = (
      <>
        {p && <AgentIcon agent={p.agent} size={20} />} <span style={{ color: teamColor(p?.team, us) }}>{p?.agentName ?? '?'}</span> · {game.abilityNames[c.ab] ?? titleCase(c.ab)}
      </>
    )
    sub = p ? `${p.name} · ${game.teams.find((t) => t.id === p.team)?.name ?? ''}` : null
    rows.push(['Agent', name(c.p)])
    rows.push(['When', `Round ${r.n}, ${c.t < 0 ? 'setup' : clock(c.t)}`])
    rows.push(['Standing at', c.at || '-'])
    if (c.aim)
      rows.push(['Aim', `looking toward ${c.aim.to}${Math.abs(c.aim.pitch) >= 15 ? `, ${Math.abs(c.aim.pitch)}° ${c.aim.pitch > 0 ? 'up' : 'down'}` : ''}`])
    rows.push(['Position', c.src === 'sup' ? 'exact' : 'rough'])
  } else if (sel.kind === 'kill') {
    const k = r.kills[sel.idx]
    if (!k) return null
    title = sel.idx === 0 ? 'First blood' : 'Kill'
    sub = `${pl(k.k)?.agentName} (${pl(k.k)?.name}) killed ${pl(k.v)?.agentName} (${pl(k.v)?.name})`
    rows.push(['Killer', name(k.k)])
    rows.push(['Victim', name(k.v)])
    rows.push(['Weapon', weaponName(k.w)])
    rows.push(['When', `Round ${r.n}, ${clock(k.t)}`])
    rows.push(['Where', k.at || '-'])
    if (sel.idx === 0 && r.firstContact) {
      const fc = r.firstContact
      rows.push([
        'Also involved',
        fc.involved.length
          ? fc.involved.map((i, j) => (
              <span key={i.p}>
                {j > 0 && ', '}
                {name(i.p)} <span className="who-player">· {i.what}</span>
              </span>
            ))
          : 'nobody else',
      ])
      rows.push(['Utility before it', plural(fc.utility.length, 'cast')])
    }
  } else if (sel.kind === 'spike') {
    const s = r.spike[sel.idx]
    if (!s) return null
    title = s.type === 'plant' ? 'Spike planted' : s.type === 'defuse' ? 'Spike defused' : 'Spike exploded'
    if (pl(s.p)) sub = `${pl(s.p).agentName} (${pl(s.p).name})`
    rows.push(['Agent', name(s.p)])
    rows.push(['When', `Round ${r.n}, ${clock(s.t)}`])
    rows.push(['Where', s.at || '-'])
  } else if (sel.kind === 'damage' && r.firstDamage) {
    const d = r.firstDamage
    title = 'First damage of the round'
    sub = `${pl(d.a)?.agentName} (${pl(d.a)?.name}) hit ${pl(d.v)?.agentName} (${pl(d.v)?.name})`
    rows.push(['Shooter', name(d.a)])
    rows.push(['Hit', name(d.v)])
    rows.push(['Damage', `${d.amt} (${weaponName(d.src)})`])
    rows.push(['When', `Round ${r.n}, ${clock(d.t)}`])
    rows.push(['Where', d.at || '-'])
  }
  return (
    <div className="mv-details">
      <div className="mv-details-title">{title}</div>
      {sub && <div className="mv-details-sub">{sub}</div>}
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
