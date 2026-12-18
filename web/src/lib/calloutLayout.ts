// Callout labels on a minimap, without overlaps.
// valorant-api.com puts some callouts very close together (Haven's "Defender Side Records" sits on top
// of "B Tower"), so labels are placed greedily: important / short names first, each one tries its own
// spot, then a nudge up or down, and is hidden if it would still cover a label that's already placed.

export interface Box {
  x0: number
  x1: number
  y0: number
  y1: number
}

export interface CalloutPos {
  name: string
  x: number // 0-1 across the minimap
  y: number // 0-1 down the minimap
}

/** Lower = placed first (more important). Sites, mid and spawns beat long, rarely used names. */
function priority(name: string): number {
  const n = name.toLowerCase()
  const key = / site$| main$|mid |spawn/.test(n) ? 0 : 1
  return key * 1000 + n.length
}

/**
 * Which labels to show and where. `size` = minimap width in the same units as `font`
 * (CSS px for the HTML overlay, viewBox units for SVG). Returns the visible labels with their
 * (possibly nudged) y position. `blocked` = boxes (0-1 fractions) already taken, e.g. player labels:
 * a callout that would cover one moves aside or is hidden.
 */
export function layoutCallouts(callouts: CalloutPos[], size: number, font: number, blocked: Box[] = []): CalloutPos[] {
  if (!size) return []
  const charW = font * 0.62 + font * 0.04 // monospace glyph + letter-spacing
  const h = (font * 1.6) / size // a full line of air between stacked labels (Pearl: "B Tunnel" under "Records")
  const pad = 5 / size
  const placed: Box[] = [...blocked]
  const out: CalloutPos[] = []
  const order = [...callouts].sort((a, b) => priority(a.name) - priority(b.name))
  for (const c of order) {
    const w = (c.name.length * charW) / size
    // own spot first, then a nudge up / down, then half a label to either side
    for (const [dx, dy] of [[0, 0], [0, -h], [0, h], [-w * 0.55, 0], [w * 0.55, 0]]) {
      // keep the whole label inside the minimap ("Defender Side Spawn" sits on the left edge)
      const x = clamp(c.x + dx, w / 2 + pad, 1 - w / 2 - pad)
      const y = clamp(c.y + dy, h / 2, 1 - h / 2)
      const box = { x0: x - w / 2 - pad, x1: x + w / 2 + pad, y0: y - h / 2, y1: y + h / 2 }
      if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) continue
      placed.push(box)
      out.push({ name: c.name, x, y })
      break
    }
  }
  return out
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? 0.5 : Math.min(hi, Math.max(lo, v)))
