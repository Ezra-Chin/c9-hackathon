// Numbered badges next to "top spot" rings on a minimap, placed so they don't sit on top of each other when spots
// are only a few metres apart (Lotus C Main: four spots in one corner). Works in pixels at a nominal minimap width;
// each badge tries the ring's top-right first, then the other diagonals / sides, and takes the first free place.

export interface RingSpot {
  x: number // 0-1 across the minimap
  y: number // 0-1 down the minimap
  size: number // ring diameter, px
}

const NOMINAL_W = 640 // px: the minimaps are ~600-700 px wide on a laptop screen
const BADGE = 24 // px: badge diameter + a little air
const ANGLES = [-45, 45, -135, 135, -90, 90, 0, 180].map((d) => (d * Math.PI) / 180)

/** Badge offsets in px from each ring's centre, in the same order as `spots`. */
export function placeRingBadges(spots: RingSpot[]): { dx: number; dy: number }[] {
  const placed: [number, number][] = []
  return spots.map((s) => {
    const cx = s.x * NOMINAL_W
    const cy = s.y * NOMINAL_W
    const r = s.size / 2 + 2
    let best = { dx: r * Math.cos(ANGLES[0]), dy: r * Math.sin(ANGLES[0]) }
    for (const a of ANGLES) {
      const dx = r * Math.cos(a)
      const dy = r * Math.sin(a)
      const free = placed.every(([px, py]) => Math.hypot(cx + dx - px, cy + dy - py) >= BADGE)
      if (free) {
        best = { dx, dy }
        break
      }
    }
    placed.push([cx + best.dx, cy + best.dy])
    return best
  })
}
