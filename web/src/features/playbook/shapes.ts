// Board item constants and geometry helpers (no React): shared by the editor, the drawing, print and PNG export.
// Items live in minimap 0-1 space; the SVG drawing uses a 1000 x 1000 viewBox over the minimap (x * S = SVG units).

import { agentName } from '../../lib/data'
import { abilityLabel } from './abilities'
import type { Item, Team, UtilKind, XY } from './types'

export const S = 1000

export const TEAM_COLOUR: Record<Team, string> = { us: '#00aeef', them: '#ff5a3c' }
export const TEAM_LABEL: Record<Team, string> = { us: 'Us', them: 'Them' }
/** Arrow / zone colours: Recon's accent blue, hot red, warm orange, white, mint. */
export const PALETTE = ['#00aeef', '#ff5a3c', '#ff9a3c', '#e6edf3', '#52e6b6']

export const ROLE_BG: Record<string, string> = { Duelist: '#ff9a3c', Initiator: '#69d1f5', Controller: '#8796a8', Sentinel: '#e8eef4' }

/** Utility footprints: fill, outline, the letter in the middle (generic markers), the default radius (minimap units).
 *  Specific abilities (abilities.ts) draw one of these footprints with the ability's icon in the middle. */
export const UTIL: Record<UtilKind, { label: string; letter: string; fill: string; stroke: string; radius: number }> = {
  smoke: { label: 'Smoke', letter: 'S', fill: 'rgba(150,160,185,.55)', stroke: '#c9d2e0', radius: 0.035 },
  flash: { label: 'Flash', letter: 'F', fill: 'rgba(255,236,120,.35)', stroke: '#ffe66b', radius: 0.02 },
  molly: { label: 'Molly', letter: 'M', fill: 'rgba(255,90,60,.4)', stroke: '#ff7a4c', radius: 0.022 },
  wall: { label: 'Wall', letter: 'W', fill: 'rgba(105,209,245,.55)', stroke: '#69d1f5', radius: 0.06 },
  trap: { label: 'Trap', letter: 'T', fill: 'rgba(82,230,182,.4)', stroke: '#52e6b6', radius: 0.014 },
  recon: { label: 'Recon', letter: 'R', fill: 'rgba(68,150,255,.18)', stroke: '#4496ff', radius: 0.05 },
  stun: { label: 'Stun / slow', letter: 'X', fill: 'rgba(190,120,255,.3)', stroke: '#b98cff', radius: 0.03 },
  other: { label: 'Other', letter: '?', fill: 'rgba(230,237,243,.2)', stroke: '#e6edf3', radius: 0.02 },
}
export const UTIL_KINDS = Object.keys(UTIL) as UtilKind[]
/** UTIL[kind], or 'other' for a kind this version doesn't know. */
export const utilOf = (k: string) => UTIL[k as UtilKind] ?? UTIL.other

export const AGENT_R = 24 // agent token radius (SVG units)

/** Bounding box of an item in 0-1 space (for the selection outline). */
export function bbox(it: Item): [number, number, number, number] {
  if (it.kind === 'arrow' || it.kind === 'zone') {
    const xs = it.points.map((p) => p[0])
    const ys = it.points.map((p) => p[1])
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }
  const r = it.kind === 'agent' ? (AGENT_R + 4) / S : it.kind === 'utility' ? Math.max(it.radius, 0.012) : 0.012
  const w = it.kind === 'text' ? Math.max(0.02, (it.text.length * 15) / S / 2) : r
  return [it.x - w, it.y - r, it.x + w, it.y + r]
}

export function centroid(points: XY[]): XY {
  const n = points.length || 1
  return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n]
}

/** Move an item by (dx, dy) in 0-1 space. */
export function moved<T extends Item>(it: T, dx: number, dy: number): T {
  if (it.kind === 'arrow' || it.kind === 'zone') return { ...it, points: it.points.map(([x, y]) => [x + dx, y + dy] as XY) }
  return { ...it, x: (it as { x: number }).x + dx, y: (it as { y: number }).y + dy }
}

/** One line for an item: 'Cypher (them)', 'Smoke (us)', 'Arrow, 4 points'. */
export function itemLabel(it: Item): string {
  switch (it.kind) {
    case 'agent':
      return `${agentName(it.agent)} (${it.team === 'us' ? 'us' : 'them'})`
    case 'utility':
      return `${abilityLabel(it) || utilOf(it.util).label} (${it.team === 'us' ? 'us' : 'them'})`
    case 'arrow':
      return `Arrow, ${it.points.length} points`
    case 'zone':
      return `Zone${it.label ? `: ${it.label}` : ''}`
    case 'text':
      return `Text: ${it.text}`
  }
}
