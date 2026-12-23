// How each board item looks: one SVG renderer shared by the editor, the printable playbook and the PNG export.
// Items live in minimap 0-1 space; the SVG uses a 1000 x 1000 viewBox over the minimap, so x * S is the SVG unit.

import { useId } from 'react'
import { AGENTS, agentName } from '../../lib/data'
import { AGENT_R, ROLE_BG, S, TEAM_COLOUR, bbox, centroid, utilOf } from './shapes'
import { abilityLabel, abilityRef, hasAngle, isBar, isPoint, isWhole } from './abilities'
import type { Item, UtilityItem, XY } from './types'

/** Which handle of a selected utility marker is being dragged. */
export type Handle = 'size' | 'rotate'

const pt = ([x, y]: XY) => `${x * S},${y * S}`

// Text styles as SVG attributes (not CSS classes), so the PNG export, which renders this SVG on its own, looks the same.
const TEXT = { fontSize: 26, fontWeight: 600, fontFamily: 'Inter, system-ui, sans-serif', stroke: '#0c0c0d', strokeWidth: 6, paintOrder: 'stroke', strokeLinejoin: 'round' } as const
const BADGE_R = 15 // the ability icon badge in the middle of a utility marker (SVG units)
const MARK = { fontSize: 14, fontWeight: 700, fontFamily: 'JetBrains Mono, ui-monospace, monospace' } as const

/** The whole drawing. `selected` gets a dashed outline (and, with `handles`, the resize / rotate handles of a utility
 *  marker: only the editor passes it); `draft` is an arrow / zone being drawn (+ the cursor). */
export function Drawing({
  items,
  selected,
  draft,
  handles,
}: {
  items: Item[]
  selected?: string | null
  draft?: { kind: 'arrow' | 'zone'; points: XY[]; colour: string; dashed: boolean } | null
  handles?: boolean
}) {
  const clip = useId().replace(/[^a-zA-Z0-9]/g, '')
  const sel = selected ? items.find((it) => it.id === selected) : undefined
  return (
    <>
      <defs>
        <clipPath id={`pb-clip-${clip}`} clipPathUnits="objectBoundingBox">
          <circle cx={0.5} cy={0.5} r={0.5} />
        </clipPath>
      </defs>
      {/* zones under everything, then utility, arrows, agents and text on top */}
      {[...items]
        .sort((a, b) => LAYER_ORDER[a.kind] - LAYER_ORDER[b.kind])
        .map((it) => (
          <g key={it.id} data-id={it.id} className={it.id === selected ? 'pb-item sel' : 'pb-item'}>
            <Shape item={it} clip={`pb-clip-${clip}`} />
            {it.id === selected && <Outline item={it} />}
          </g>
        ))}
      {/* handles above everything so a marker under an agent can still be turned */}
      {handles && sel?.kind === 'utility' && (
        <g data-id={sel.id}>
          <Handles item={sel} />
        </g>
      )}
      {draft && draft.points.length > 0 && <Draft {...draft} />}
    </>
  )
}

const LAYER_ORDER: Record<Item['kind'], number> = { zone: 0, utility: 1, arrow: 2, agent: 3, text: 4 }

function Shape({ item: it, clip }: { item: Item; clip: string }) {
  switch (it.kind) {
    case 'agent': {
      const ref = AGENTS[it.agent]
      return (
        <g transform={`translate(${it.x * S} ${it.y * S})`}>
          <title>{`${agentName(it.agent)} (${it.team === 'us' ? 'us' : 'them'})`}</title>
          <circle r={AGENT_R + 4} fill="#0c0c0d" stroke={TEAM_COLOUR[it.team]} strokeWidth={5} />
          <circle r={AGENT_R} fill={ROLE_BG[ref?.role ?? ''] ?? '#1c1c1f'} />
          {ref ? (
            <image href={ref.icon} x={-AGENT_R} y={-AGENT_R} width={AGENT_R * 2} height={AGENT_R * 2} clipPath={`url(#${clip})`} />
          ) : (
            <text {...MARK} fill="#0c0c0d" textAnchor="middle" dy="0.35em">
              {agentName(it.agent).slice(0, 2).toUpperCase()}
            </text>
          )}
        </g>
      )
    }
    case 'utility': {
      const u = utilOf(it.util)
      const r = it.radius * S
      const ring = TEAM_COLOUR[it.team]
      const ab = abilityRef(it.agent, it.ability)
      const label = abilityLabel(it)
      // the badge in the middle: the ability's icon (specific abilities) or the footprint's letter (generic markers)
      const badge = ab?.icon ? (
        <>
          <circle r={BADGE_R} fill="#0c0c0d" stroke={ring} strokeWidth={4} />
          <image href={ab.icon} x={-BADGE_R * 0.68} y={-BADGE_R * 0.68} width={BADGE_R * 1.36} height={BADGE_R * 1.36} />
        </>
      ) : (
        <>
          <circle r={label ? BADGE_R : 11} fill="#0c0c0d" stroke={ring} strokeWidth={3} />
          <text {...MARK} textAnchor="middle" dy="0.35em" fill={u.stroke}>
            {label ? (it.ability ?? '?').slice(0, 2).toUpperCase() : u.letter}
          </text>
        </>
      )
      const title = <title>{`${label || u.label} (${it.team === 'us' ? 'us' : 'them'})`}</title>
      const angle = it.angle ?? 0
      if (isBar(it)) {
        // a wall or strip: a bar of length 2 x radius (and the strip's width), turned by `angle`; a cross = two bars
        const h = it.width != null ? Math.max(it.width * S, 5) : 14
        const bar = (rot: number) => (
          <rect transform={rot ? `rotate(${rot})` : undefined} x={-r} y={-h / 2} width={r * 2} height={h} rx={Math.min(h / 2, 7)} fill={u.fill} stroke={u.stroke} strokeWidth={h < 8 ? 2 : 3} />
        )
        return (
          <g transform={`translate(${it.x * S} ${it.y * S}) rotate(${angle})`}>
            {title}
            {bar(0)}
            {it.cross && bar(90)}
            <g transform={`rotate(${-angle})`}>{badge}</g>
          </g>
        )
      }
      if (it.arc != null) {
        // a cone of `arc` degrees with radius r, pointing along `angle` (0 = right)
        const half = ((it.arc / 2) * Math.PI) / 180
        const d = `M0 0 L${r * Math.cos(half)} ${-r * Math.sin(half)} A${r} ${r} 0 0 1 ${r * Math.cos(half)} ${r * Math.sin(half)} Z`
        return (
          <g transform={`translate(${it.x * S} ${it.y * S})`}>
            {title}
            <path d={d} transform={`rotate(${angle})`} fill={u.fill} stroke={u.stroke} strokeWidth={3} strokeDasharray={it.util === 'stun' ? '4 6' : undefined} strokeLinejoin="round" />
            {badge}
          </g>
        )
      }
      return (
        <g transform={`translate(${it.x * S} ${it.y * S})`}>
          {title}
          <circle r={r} fill={u.fill} stroke={u.stroke} strokeWidth={3} strokeDasharray={it.util === 'recon' ? '10 8' : it.util === 'stun' ? '4 6' : undefined} />
          {/* a generic trap marker: a tripwire line through it */}
          {it.util === 'trap' && !it.ability && <path d={`M${-r * 2.2} 0 L${r * 2.2} 0`} transform={`rotate(${angle})`} stroke={u.stroke} strokeWidth={3} />}
          {badge}
        </g>
      )
    }
    case 'arrow':
      return <Arrow points={it.points} colour={it.colour} dashed={it.dashed} />
    case 'zone':
      return (
        <g>
          <polygon points={it.points.map(pt).join(' ')} fill={it.colour} fillOpacity={0.18} stroke={it.colour} strokeWidth={3} strokeDasharray="12 8" strokeLinejoin="round" />
          {it.label && (
            <text {...TEXT} x={centroid(it.points)[0] * S} y={centroid(it.points)[1] * S} textAnchor="middle" fill={it.colour}>
              {it.label}
            </text>
          )}
        </g>
      )
    case 'text':
      return (
        <text {...TEXT} x={it.x * S} y={it.y * S} textAnchor="middle" dy="0.35em" fill={it.colour ?? '#e6edf3'}>
          {it.text || ' '}
        </text>
      )
  }
}

/** A path with an arrowhead at the end (drawn by hand so it always has the path's colour). Wide invisible hit line. */
function Arrow({ points, colour, dashed }: { points: XY[]; colour: string; dashed: boolean }) {
  if (points.length < 2) return null
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${pt(p).replace(',', ' ')}`).join(' ')
  const [x1, y1] = points[points.length - 2]
  const [x2, y2] = points[points.length - 1]
  const a = Math.atan2((y2 - y1) * S, (x2 - x1) * S)
  const L = 26
  const tip = [x2 * S, y2 * S]
  const head = [a + Math.PI * 0.84, a - Math.PI * 0.84].map((t) => `${tip[0] + L * Math.cos(t)},${tip[1] + L * Math.sin(t)}`)
  return (
    <g>
      <path d={d} fill="none" stroke="transparent" strokeWidth={26} pointerEvents="stroke" />
      <path d={d} fill="none" stroke="#0c0c0d" strokeOpacity={0.55} strokeWidth={10} strokeLinejoin="round" strokeLinecap="round" />
      <path d={d} fill="none" stroke={colour} strokeWidth={5} strokeDasharray={dashed ? '16 12' : undefined} strokeLinejoin="round" strokeLinecap="round" />
      <polygon points={`${tip.join(',')} ${head.join(' ')}`} fill={colour} stroke="#0c0c0d" strokeWidth={2} strokeLinejoin="round" />
    </g>
  )
}

function Draft({ kind, points, colour, dashed }: { kind: 'arrow' | 'zone'; points: XY[]; colour: string; dashed: boolean }) {
  return (
    <g className="pb-draft">
      {kind === 'arrow' ? (
        <Arrow points={points.length > 1 ? points : [points[0], points[0]]} colour={colour} dashed={dashed} />
      ) : (
        <polygon points={points.map(pt).join(' ')} fill={colour} fillOpacity={0.12} stroke={colour} strokeWidth={3} strokeDasharray="6 6" />
      )}
      {points.slice(0, -1).map((p, i) => (
        <circle key={i} cx={p[0] * S} cy={p[1] * S} r={6} fill={colour} />
      ))}
    </g>
  )
}

/** Resize + rotate handles of the selected utility marker (editor only). On the marker's axis: a square at its edge / end
 *  (drag = bigger / smaller) and, for markers that turn, a round handle past it on a stem (drag = turn). A long wall
 *  whose end is off the map gets its handles on the other end, or pulled in, so they're always reachable. */
function Handles({ item: it }: { item: UtilityItem }) {
  if (isPoint(it.ability) && !it.width) return null
  const whole = isWhole(it.ability)
  const turns = hasAngle(it)
  const cx = it.x * S
  const cy = it.y * S
  const base = Math.max(whole ? 60 : it.radius * S, BADGE_R + 16) // past the badge on tiny markers
  const STEM = 44
  // the directions the handles can sit on: the axis, and its back end for symmetric shapes (walls, strips, circles)
  const dirs = [it.angle ?? 0, ...(it.arc == null ? [(it.angle ?? 0) + 180] : [])]
  const room = (deg: number) => {
    // how far along `deg` from the centre stays inside the map (with a margin)
    const t = (deg * Math.PI) / 180
    const [dx, dy] = [Math.cos(t), Math.sin(t)]
    const lim = (c: number, d: number) => (d > 1e-9 ? (S - 14 - c) / d : d < -1e-9 ? (14 - c) / d : Infinity)
    return Math.max(Math.min(lim(cx, dx), lim(cy, dy)), 0)
  }
  const need = base + (turns ? STEM : 0)
  const deg = dirs.find((d) => room(d) >= need) ?? dirs.reduce((a, b) => (room(b) > room(a) ? b : a))
  const max = room(deg)
  const rotAt = Math.min(base + STEM, max)
  const sizeAt = Math.min(base, turns ? Math.max(rotAt - STEM * 0.6, BADGE_R + 8) : max)
  const t = (deg * Math.PI) / 180
  const at = (d: number): XY => [cx + d * Math.cos(t), cy + d * Math.sin(t)]
  const [sx, sy] = at(sizeAt)
  const [rx, ry] = at(rotAt)
  return (
    <g className="pb-handles">
      {turns && <line x1={whole ? cx : sx} y1={whole ? cy : sy} x2={rx} y2={ry} stroke="#f2f2f3" strokeWidth={2.5} />}
      {!whole && (
        <g data-handle="size" className="pb-handle size">
          <title>Drag to resize</title>
          <circle cx={sx} cy={sy} r={22} fill="transparent" />
          <rect x={sx - 9} y={sy - 9} width={18} height={18} rx={3} fill="#fff" stroke="#0c0c0d" strokeWidth={3} />
        </g>
      )}
      {turns && (
        <g data-handle="rotate" className="pb-handle rotate">
          <title>Drag to rotate (Shift: no snapping)</title>
          <circle cx={rx} cy={ry} r={22} fill="transparent" />
          <circle cx={rx} cy={ry} r={11} fill="#0c0c0d" stroke="#fff" strokeWidth={3} />
          <path d={`M${rx - 4.5} ${ry - 1.5} a5 5 0 1 1 1.5 5`} fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" />
        </g>
      )}
    </g>
  )
}

function Outline({ item }: { item: Item }) {
  const [x0, y0, x1, y1] = bbox(item)
  const pad = 10
  return <rect className="pb-outline" fill="none" stroke="#f2f2f3" strokeWidth={3} strokeDasharray="8 6" x={x0 * S - pad} y={y0 * S - pad} width={(x1 - x0) * S + pad * 2} height={(y1 - y0) * S + pad * 2} rx={8} />
}

