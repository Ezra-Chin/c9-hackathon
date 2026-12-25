import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { layoutCallouts, overlaps, type Box } from '../../lib/calloutLayout'
import { AGENTS, MAPS, minimapSrc } from '../../lib/data'
import { MapBase } from '../../components/ui'
import { pressable } from '../../components/pressable'
import { THEM, US, whoText } from './agents'
import { selectionXY, type Layer, type Selection } from './selection'
import { weaponName } from './weapons'
import { clock, type Cast, type GameFile, type Round, type XY } from './types'

const S = 1000 // SVG units across the minimap

interface Props {
  game: GameFile
  rounds: Round[]
  allRounds: boolean
  layers: Record<Layer, boolean>
  hidden: Set<string> // player ids whose agent is toggled off
  time: number // only events at or before this round time are drawn (single-round mode)
  us: string // the scouted team: blue circles; the opponent: red diamonds (whatever the point of view)
  selected: Selection | null
  onSelect: (s: Selection) => void
}

const P = (xy: XY) => [xy[0] * S, xy[1] * S] as const
const MIN_PX = 11 // smallest rendered text on the map (CSS px), however small the minimap is drawn

/** Text scale for the map: 1 on a big minimap, more when it's drawn small, so the smallest label (12 units) stays MIN_PX. */
function useTextScale() {
  const ref = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.getBoundingClientRect().width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const unitsPerPx = width ? S / width : 1
  return { ref, f: Math.max(1, (MIN_PX * unitsPerPx) / 12), callout: Math.max(15, MIN_PX * unitsPerPx) }
}

/** A player label next to a marker: to the right, or to the left near the right edge so it stays on the map. */
function labelAt(x: number, y: number, dy: number, f: number, flip = x > S * 0.78) {
  return { x: flip ? x - 14 : x + 14, y: Math.min(S - 6 * f, Math.max(16 * f, y + dy)), textAnchor: flip ? ('end' as const) : ('start' as const) }
}
type LabelPos = ReturnType<typeof labelAt>

/** The space a player label (agent 14 + player 12 units, times the text scale f) takes, as a 0-1 box, so callouts keep clear of it. */
function labelBox(at: LabelPos, agent: string, name: string, f: number): Box {
  const w = (agent.length * 14 * 0.6 + (name.length + 1) * 12 * 0.55) * f
  const x0 = at.textAnchor === 'end' ? at.x - w : at.x
  return { x0: (x0 - 4) / S, x1: (x0 + w + 4) / S, y0: (at.y - 15 * f) / S, y1: (at.y + 5 * f) / S }
}

/** Put a player label beside its marker where it doesn't cover another player label: own side first, then the
 * other side, then a line up or down. Adds the chosen box to `taken`. */
function placeLabel(taken: Box[], x: number, y: number, dy: number, agent: string, name: string, f: number): LabelPos {
  const flip = x > S * 0.78
  const box = (at: LabelPos) => labelBox(at, agent, name, f)
  // own side, other side, then a line or two up / down on either side
  const tries = [0, -18, 18, -36, 36].flatMap((d) => [labelAt(x, y, dy + d * f, f, flip), labelAt(x, y, dy + d * f, f, !flip)]).filter(
    (at) => (at.textAnchor === 'start' ? box(at).x1 <= 1.03 : box(at).x0 >= -0.03),
  )
  const at = tries.find((t) => !taken.some((b) => overlaps(b, box(t)))) ?? tries[0] ?? labelAt(x, y, dy, f)
  taken.push(box(at))
  return at
}

function Cross({ xy, color, size = 9, width = 3.2 }: { xy: XY; color: string; size?: number; width?: number }) {
  const [x, y] = P(xy)
  return (
    <g stroke={color} strokeWidth={width} strokeLinecap="round" className="mv-nohit">
      <path d={`M${x - size} ${y - size}L${x + size} ${y + size}M${x + size} ${y - size}L${x - size} ${y + size}`} stroke="#0a0a0b" strokeWidth={width + 2.5} />
      <path d={`M${x - size} ${y - size}L${x + size} ${y + size}M${x + size} ${y - size}L${x - size} ${y + size}`} />
    </g>
  )
}

export function MatchMap({ game, rounds, allRounds, layers, hidden, time, us, selected, onSelect }: Props) {
  const teamColor = (teamId: string | null | undefined) => (teamId === us ? US : THEM) // see agents.ts
  const player = (pid: string) => game.players[pid]
  const visibleAt = (t: number) => allRounds || t <= time
  const shown = (pid: string) => !hidden.has(pid)
  const { ref, f, callout } = useTextScale()

  const nodes: ReactNode[] = []
  const top: ReactNode[] = [] // drawn last (first-contact markers above utility)
  const labels: Box[] = [] // player labels on the map; callouts make room for them
  const markers: [number, number][] = [] // where dots / kills / spike sit; callouts move off them when they can

  for (const r of rounds) {
    const fc = r.firstContact
    const fcKill = fc ? r.kills[fc.kill] : null
    const fcUtility = new Set(layers.contact && fc && (!allRounds) ? fc.utility : [])

    // ---------------- utility
    const castNode = (c: Cast, emphasise: boolean) => {
      const pl = player(c.p)
      if (!pl) return null
      const color = teamColor(pl.team)
      const [x, y] = P(c.xy)
      const small = allRounds
      // one round: a bigger marker with the agent's icon in it; all rounds: small team dots
      const icon = small ? null : AGENTS[pl.agent]?.icon
      const rad = small ? 5 : icon ? 13 : 8
      const isSel = selected?.kind === 'cast' && selected.round === r.n && selected.id === c.id
      return (
        <g key={`c${r.n}-${c.id}`} className="mv-hit" {...pressable(() => onSelect({ kind: 'cast', round: r.n, id: c.id }))} opacity={small ? 0.8 : 1}>
          <title>{`${whoText(game, c.p)} · ${game.abilityNames[c.ab] ?? c.ab} · R${r.n} ${clock(c.t)}${c.at ? ` · ${c.at}` : ''}`}</title>
          {emphasise && <circle cx={x} cy={y} r={rad + 7} fill="none" stroke="#fff" strokeWidth={2} strokeDasharray="4 3" />}
          {c.aim && !small && (
            <g stroke={color} strokeWidth={2.4} strokeLinecap="round">
              <line x1={x} y1={y} x2={x + c.aim.d[0] * 30} y2={y + c.aim.d[1] * 30} />
              <path
                d={`M${x + c.aim.d[0] * 34} ${y + c.aim.d[1] * 34}l${-c.aim.d[0] * 9 - c.aim.d[1] * 6} ${-c.aim.d[1] * 9 + c.aim.d[0] * 6}l${c.aim.d[1] * 12} ${-c.aim.d[0] * 12}z`}
                fill={color}
                strokeWidth={1}
              />
            </g>
          )}
          {pl.team === us ? (
            <circle cx={x} cy={y} r={rad} fill={color} stroke={isSel ? '#fff' : '#0a0a0b'} strokeWidth={isSel ? 3 : 2} />
          ) : (
            <rect x={x - rad * 0.85} y={y - rad * 0.85} width={rad * 1.7} height={rad * 1.7} transform={`rotate(45 ${x} ${y})`} fill={color} stroke={isSel ? '#fff' : '#0a0a0b'} strokeWidth={isSel ? 3 : 2} />
          )}
          {icon && <image href={icon} x={x - 10} y={y - 10} width={20} height={20} clipPath="url(#mv-icon-clip)" className="mv-nohit" />}
        </g>
      )
    }
    for (const c of r.casts) {
      if (!visibleAt(c.t) || !shown(c.p)) continue
      if (layers.utility || fcUtility.has(c.id)) {
        nodes.push(castNode(c, fcUtility.has(c.id)))
        markers.push(c.xy)
      }
    }

    // ---------------- all kills
    if (layers.kills) {
      r.kills.forEach((k, i) => {
        if (!visibleAt(k.t) || !k.kxy || !k.vxy) return
        if (layers.contact && fc && i === fc.kill) return // drawn bigger by the first-contact layer
        const kp = player(k.k)
        const [x1, y1] = P(k.kxy)
        const [x2, y2] = P(k.vxy)
        const col = teamColor(kp?.team)
        markers.push(k.kxy, k.vxy)
        nodes.push(
          <g key={`k${r.n}-${i}`} className="mv-hit" {...pressable(() => onSelect({ kind: 'kill', round: r.n, idx: i }))}>
            <title>{`${whoText(game, k.k)} killed ${whoText(game, k.v)} · R${r.n} ${clock(k.t)}`}</title>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={1.6} strokeOpacity={0.55} />
            <circle cx={x1} cy={y1} r={allRounds ? 4 : 5.5} fill={col} stroke="#0a0a0b" strokeWidth={1.5} />
            <Cross xy={k.vxy} color={teamColor(player(k.v)?.team)} size={allRounds ? 4.5 : 6} width={2.2} />
          </g>,
        )
      })
    }

    // ---------------- first contact
    if (layers.contact && fc && fcKill && fcKill.kxy && fcKill.vxy && visibleAt(fcKill.t)) {
      const [x1, y1] = P(fcKill.kxy)
      const [x2, y2] = P(fcKill.vxy)
      const col = allRounds ? teamColor(fc.winner) : teamColor(player(fcKill.k)?.team)
      const killer = player(fcKill.k)
      markers.push(fcKill.kxy, fcKill.vxy)
      const killerAt = !allRounds && killer ? placeLabel(labels, x1, y1, -8, killer.agentName, killer.name, f) : labelAt(x1, y1, -8, f)
      // the weapon sits by the middle of the line: above it, or below when the killer's label is there
      const wName = fcKill.w ? weaponName(fcKill.w) : ''
      const wBox = (dy: number): Box => ({ x0: ((x1 + x2) / 2 - wName.length * 3.6 * f) / S, x1: ((x1 + x2) / 2 + wName.length * 3.6 * f) / S, y0: ((y1 + y2) / 2 + dy - 11 * f) / S, y1: ((y1 + y2) / 2 + dy + 3 * f) / S })
      const wDy = [-8, 18 * f, -8 - 16 * f, 18 * f + 16 * f].find((dy) => !labels.some((b) => overlaps(b, wBox(dy)))) ?? null
      if (!allRounds && wName && wDy !== null) labels.push(wBox(wDy))
      if (!allRounds) {
        for (const inv of fc.involved) {
          const pl = player(inv.p)
          if (!pl || !shown(inv.p)) continue
          const [x, y] = P(inv.xy)
          const at = placeLabel(labels, x, y, 4, pl.agentName, pl.name, f)
          top.push(
            <g key={`inv${r.n}-${inv.p}`} className="mv-nohit">
              <circle cx={x} cy={y} r={11} fill="none" stroke={teamColor(pl.team)} strokeWidth={2.5} strokeDasharray="3 3" />
              <text {...at} className="mv-label">
                {pl.agentName}
                <tspan className="mv-label-sm"> {pl.name}</tspan>
              </text>
              <title>{`${whoText(game, inv.p)} · ${inv.what}`}</title>
            </g>,
          )
        }
      }
      top.push(
        <g key={`fc${r.n}`} className="mv-hit" {...pressable(() => onSelect({ kind: 'kill', round: r.n, idx: fc.kill }))}>
          <title>{`First contact R${r.n}: ${whoText(game, fcKill.k)} killed ${whoText(game, fcKill.v)}`}</title>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#0a0a0b" strokeWidth={allRounds ? 4.5 : 6} strokeOpacity={0.7} />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={allRounds ? 2.5 : 3.5} />
          <circle cx={x1} cy={y1} r={allRounds ? 6.5 : 10} fill={col} stroke="#0a0a0b" strokeWidth={2} />
          <Cross xy={fcKill.vxy} color={allRounds ? col : teamColor(player(fcKill.v)?.team)} size={allRounds ? 6 : 9} />
          {allRounds ? (
            <text x={x1} y={y1 - 10 * f} className="mv-label mv-label-sm" textAnchor="middle">{r.n}</text>
          ) : (
            <>
              <text {...killerAt} className="mv-label mv-label-strong">
                {player(fcKill.k)?.agentName}
                <tspan className="mv-label-sm"> {player(fcKill.k)?.name}</tspan>
              </text>
              {wDy !== null && (
                <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 + wDy} className="mv-label mv-label-sm" textAnchor="middle">
                  {wName}
                </text>
              )}
            </>
          )}
        </g>,
      )
    }

    // ---------------- spike
    if (layers.spike) {
      r.spike.forEach((s, i) => {
        if (!s.xy || !visibleAt(s.t)) return
        const [x, y] = P(s.xy)
        markers.push(s.xy)
        const fill = s.type === 'plant' ? '#ff9a3c' : s.type === 'defuse' ? '#52e6b6' : '#ff3c2a'
        const letter = s.type === 'plant' ? 'P' : s.type === 'defuse' ? 'D' : '✸'
        top.push(
          <g key={`s${r.n}-${i}`} className="mv-hit" {...pressable(() => onSelect({ kind: 'spike', round: r.n, idx: i }))}>
            <title>{s.type === 'explode' ? 'Spike exploded' : `${whoText(game, s.p)} ${s.type === 'plant' ? 'planted' : 'defused'} the spike`}</title>
            <rect x={x - 10} y={y - 10} width={20} height={20} rx={4} transform={`rotate(45 ${x} ${y})`} fill={fill} stroke="#0a0a0b" strokeWidth={2} />
            <text x={x} y={y + 4.5} textAnchor="middle" className="mv-spike-letter">{letter}</text>
          </g>,
        )
      })
    }
  }

  const sel = selectionXY(game, selected)
  return (
    <div className="mv-minimap">
      <MapBase className="mv-base" src={MAPS[game.map.name.toLowerCase()]?.minimap ?? minimapSrc(game.map.name)} name={game.map.name} />
      <svg ref={ref} viewBox={`0 0 ${S} ${S}`} preserveAspectRatio="none" style={{ '--tf': f, '--cf': callout } as CSSProperties}>
        <defs>
          <clipPath id="mv-icon-clip" clipPathUnits="objectBoundingBox">
            <circle cx={0.5} cy={0.5} r={0.5} />
          </clipPath>
        </defs>
        {layoutCallouts(game.map.callouts.map((c) => ({ name: c.name, x: c.xy[0], y: c.xy[1] })), S, callout, labels, markers).map((c) => (
          <text key={c.name} x={c.x * S} y={c.y * S} className="mv-callout" textAnchor="middle" dominantBaseline="central">
            {c.name}
          </text>
        ))}
        {nodes}
        {top}
        {sel && <circle cx={sel[0] * S} cy={sel[1] * S} r={20} className="mv-pulse" />}
      </svg>
    </div>
  )
}
