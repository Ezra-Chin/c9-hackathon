// Numbered badges next to "top spot" rings on a minimap (Utility tab), placed so they don't sit on top of each other
// or on the callout names when spots are only a few meters apart (Lotus C Main: four spots in one corner).
// Works in pixels at the minimap's real width. Each badge tries the ring's edge first, then steps further out
// (with a thin leader line back to its ring); every candidate is scored and the cheapest one wins.

import { layoutCallouts, type CalloutPos } from './calloutLayout'

export interface RingSpot {
  x: number // 0-1 across the minimap
  y: number // 0-1 down the minimap
  size: number // ring diameter, px
}

export type Label = CalloutPos

export interface Badge {
  dx: number // px from the ring's center
  dy: number
  leader: boolean // the badge sits away from its ring: draw a line back to it
}

const NOMINAL_W = 640 // px, when the minimap hasn't been measured yet
const BADGE = 22 // px: badge diameter + a little air
const ANGLES = [-45, -135, 45, 135, -90, 90, 0, 180, -22, -158, 22, 158, -68, -112, 68, 112].map((d) => (d * Math.PI) / 180)
const STEPS = [2, 14, 28, 44, 62, 84] // px beyond the ring's edge
const AIR = 3 // px kept clear around a callout name

/** Badge offsets from each ring's center, in the same order as `spots` (rank 1 first gets the best place). */
export function placeRingBadges(spots: RingSpot[], labels: Label[] = [], width = 0): Badge[] {
  const W = width || NOMINAL_W
  const font = W < 520 ? 10 : 10.5
  // the callout names actually drawn (same layout as CalloutLabels), not every callout
  const boxes = layoutCallouts(labels, W, font).map((l) => {
    const w = l.name.length * font * 0.66 + 6 + 2 * AIR
    const h = font * 1.5 + 2 * AIR
    return { x0: l.x * W - w / 2, x1: l.x * W + w / 2, y0: l.y * W - h / 2, y1: l.y * W + h / 2 }
  })
  const rings = spots.map((s) => ({ x: s.x * W, y: s.y * W, r: s.size / 2 }))
  const placed: [number, number][] = []
  return spots.map((_, k) => {
    const { x: cx, y: cy, r } = rings[k]
    let best: Badge & { cost: number } = { dx: 0, dy: -r, leader: false, cost: Infinity }
    for (const [si, step] of STEPS.entries()) {
      for (const [ai, a] of ANGLES.entries()) {
        const d = r + step
        const dx = d * Math.cos(a)
        const dy = d * Math.sin(a)
        const bx = cx + dx
        const by = cy + dy
        const br = BADGE / 2
        let cost = si * 40 + ai // closer first, then the preferred angles
        if (bx < br || by < br || bx > W - br || by > W - br) cost += 5000
        for (const [px, py] of placed) if (Math.hypot(bx - px, by - py) < BADGE) cost += 2000
        // not inside (or on the outline of) another ring
        rings.forEach((o, j) => {
          if (j !== k && Math.hypot(bx - o.x, by - o.y) < o.r + br) cost += 150
        })
        // not on a callout name, and the leader line back to the ring doesn't cross one either
        for (const b of boxes) {
          if (bx + br > b.x0 && bx - br < b.x1 && by + br > b.y0 && by - br < b.y1) cost += 300
          else if (step > STEPS[0] && crosses(cx + r * Math.cos(a), cy + r * Math.sin(a), bx, by, b)) cost += 120
        }
        if (cost < best.cost) best = { dx, dy, leader: step > STEPS[0], cost }
      }
    }
    placed.push([cx + best.dx, cy + best.dy])
    return { dx: best.dx, dy: best.dy, leader: best.leader }
  })
}

/** Does the segment (x0,y0)-(x1,y1) pass through the box? Sampled every ~3 px: leader lines are short. */
function crosses(x0: number, y0: number, x1: number, y1: number, b: { x0: number; x1: number; y0: number; y1: number }) {
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3))
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n
    const y = y0 + ((y1 - y0) * i) / n
    if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return true
  }
  return false
}
