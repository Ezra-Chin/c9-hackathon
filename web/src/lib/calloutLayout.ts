// Callout labels on a minimap, without overlaps.
// valorant-api.com puts some callouts very close together (Haven's "Defender Side Records" sits on top
// of "B Tower", Corrode's "Mid Window" / "Mid Stairs" / "Mid Top"), so labels are placed greedily:
// important / short names first, each one tries its own spot, then a nudge up or down or to the side,
// and is hidden if it would still cover a label that's already placed.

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

/** Lower = placed first (more important): sites, then mains / spawns / links, then mid, then the rest. Shorter names first within a rank. */
function priority(name: string): number {
  const n = name.toLowerCase()
  const rank = / site$/.test(n) ? 0 : / main$|spawn| link$/.test(n) ? 1 : /^mid /.test(n) ? 2 : 3
  return rank * 1000 + n.length
}

export const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0

/**
 * Which labels to show and where. `size` = minimap width in the same units as `font`
 * (CSS px for the HTML overlay, viewBox units for SVG). Returns the visible labels with their
 * (possibly nudged) position.
 * `blocked` = boxes (0-1 fractions) already taken, e.g. player labels: a callout never covers one.
 * `markers` = points (0-1) with something drawn on them (utility dots, kills): a callout moves off them
 * when one of its other spots is free, and stays on its own spot otherwise (a callout under a dot beats no callout).
 */
export function layoutCallouts(callouts: CalloutPos[], size: number, font: number, blocked: Box[] = [], markers: [number, number][] = []): CalloutPos[] {
  if (!size) return []
  const charW = font * 0.62 + font * 0.04 // monospace glyph + letter-spacing
  const h = (font * 1.6) / size // a full line of air between stacked labels (Pearl: "B Tunnel" under "Records")
  const pad = (font * 0.6) / size // about a character of air beside a label, so "Mid Window Mid Stairs" doesn't read as one name
  const dot = (font * 0.6) / size // half a marker
  const placed: Box[] = [...blocked]
  const out: CalloutPos[] = []
  const order = [...callouts].sort((a, b) => priority(a.name) - priority(b.name))
  for (const c of order) {
    const w = (c.name.length * charW) / size
    // own spot first, then a nudge up / down, then half a label to either side, then two lines up / down
    const tries = [
      [0, 0],
      [0, -h],
      [0, h],
      [-w * 0.55, 0],
      [w * 0.55, 0],
      [0, -2 * h],
      [0, 2 * h],
    ].map(([dx, dy]) => {
      // keep the whole label inside the minimap ("Defender Side Spawn" sits on the left edge)
      const x = clamp(c.x + dx, w / 2 + pad, 1 - w / 2 - pad)
      const y = clamp(c.y + dy, h / 2, 1 - h / 2)
      return { x, y, box: { x0: x - w / 2 - pad, x1: x + w / 2 + pad, y0: y - h / 2, y1: y + h / 2 } }
    })
    const free = tries.filter((t) => !placed.some((p) => overlaps(t.box, p)))
    if (!free.length) continue // hidden: every spot would cover a more important label
    const text = (b: Box) => ({ x0: b.x0 + pad - dot, x1: b.x1 - pad + dot, y0: b.y0 + h * 0.2 - dot, y1: b.y1 - h * 0.2 + dot })
    const clear = (b: Box) => !markers.some(([mx, my]) => overlaps(text(b), { x0: mx, x1: mx, y0: my, y1: my }))
    const pick = free.find((t) => clear(t.box)) ?? free[0]
    placed.push(pick.box)
    out.push({ name: c.name, x: pick.x, y: pick.y })
  }
  return out
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? 0.5 : Math.min(hi, Math.max(lo, v)))

/**
 * Numbered pins (top spots) that would sit on top of each other, pushed apart just enough to read both
 * (Lotus: "A Site" and "A Hut" plants are a pin width apart). `gap` = the smallest centre distance, in 0-1
 * minimap units (pin size / minimap width). Pins that are already clear don't move; all stay on the map.
 */
export function spreadPins(points: [number, number][], gap: number): [number, number][] {
  const out = points.map(([x, y]) => [x, y] as [number, number])
  if (!(gap > 0)) return out
  for (let iter = 0; iter < 40; iter++) {
    let moved = false
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) {
        let dx = out[j][0] - out[i][0]
        let dy = out[j][1] - out[i][1]
        let d = Math.hypot(dx, dy)
        if (d >= gap - 1e-6) continue
        if (d < 1e-6) [dx, dy, d] = [0, 1, 1] // same spot: stack the later pin below
        const push = (gap - d) / 2 + 1e-4
        const ux = (dx / d) * push
        const uy = (dy / d) * push
        out[i] = [clamp(out[i][0] - ux, gap / 2, 1 - gap / 2), clamp(out[i][1] - uy, gap / 2, 1 - gap / 2)]
        out[j] = [clamp(out[j][0] + ux, gap / 2, 1 - gap / 2), clamp(out[j][1] + uy, gap / 2, 1 - gap / 2)]
        moved = true
      }
    if (!moved) break
  }
  return out
}
