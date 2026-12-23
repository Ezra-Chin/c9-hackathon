import { useEffect, useRef } from 'react'

/** Classic "football heatmap": soft blobs per grid cell, colored teal -> cream -> coral -> red by density (kept clear of the amber accent). */
export function Heatmap({ bins, cells }: { bins: number; cells: [number, number, number][] }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const size = 800 // internal resolution; CSS scales it to the minimap box
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, size, size)
    if (!cells.length) return

    // 1. paint each cell as a soft gray blob; overlapping blobs add up
    const max = Math.max(...cells.map((c) => c[2]))
    const cell = size / bins
    const radius = cell * 2.2
    for (const [i, j, count] of cells) {
      const x = (i + 0.5) * cell
      const y = (j + 0.5) * cell
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius)
      g.addColorStop(0, `rgba(0,0,0,${0.35 + 0.65 * (count / max)})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, Math.PI * 2)
      ctx.fill()
    }

    // 2. turn the "how much paint" value into a color ramp
    const img = ctx.getImageData(0, 0, size, size)
    const px = img.data
    for (let p = 0; p < px.length; p += 4) {
      const a = px[p + 3] / 255
      if (a === 0) continue
      const [r, g, b] = ramp(a)
      px[p] = r
      px[p + 1] = g
      px[p + 2] = b
      px[p + 3] = Math.min(255, 40 + a * 230)
    }
    ctx.putImageData(img, 0, 0)
  }, [bins, cells])

  return <canvas ref={ref} />
}

const STOPS: [number, [number, number, number]][] = [
  [0, [20, 66, 74]],
  [0.3, [63, 193, 201]],
  [0.55, [236, 226, 196]],
  [0.75, [255, 125, 58]],
  [1, [255, 60, 50]],
]

function ramp(t: number): [number, number, number] {
  for (let k = 1; k < STOPS.length; k++) {
    const [t1, c1] = STOPS[k]
    const [t0, c0] = STOPS[k - 1]
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0)
      return [0, 1, 2].map((n) => Math.round(c0[n] + (c1[n] - c0[n]) * f)) as [number, number, number]
    }
  }
  return STOPS[STOPS.length - 1][1]
}
