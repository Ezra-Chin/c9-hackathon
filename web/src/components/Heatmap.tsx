import { useEffect, useRef } from 'react'

/** Heat steps, fewest -> most: teal -> cream -> orange -> red. Shared by the canvas and the legend (<Ramp />). */
const HEAT_STEPS = ['#3fc1c9', '#f2e6c4', '#ff8a3a', '#ff4a3a']
const SQUARE_PX = 18 // about how big one square shows on screen

/** Which step a square with `count` falls in: log scale up to the busiest square, so both a 1-in-5 and a 3-in-45 square show. */
function heatStep(count: number, max: number) {
  if (max <= 1) return 0
  return Math.min(HEAT_STEPS.length - 1, Math.max(0, Math.floor((Math.log(count) / Math.log(max)) * HEAT_STEPS.length)))
}

/** Grid heatmap: each block of the map with events is one solid square, colored by its step (no blur, no blending). */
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

    // on a small map the data's fine grid (40 x 40) is summed into 2 x 2 blocks, so the squares stay ~18 px and scattered events
    // read as areas, not specks; a big map shows every cell
    const across = canvas.clientWidth ? canvas.clientWidth / SQUARE_PX : 20
    const block = Math.max(1, Math.round(bins / across))
    const n = Math.ceil(bins / block)
    const sums = new Map<number, number>()
    for (const [i, j, count] of cells) {
      if (count <= 0) continue
      const k = Math.floor(i / block) * n + Math.floor(j / block)
      sums.set(k, (sums.get(k) ?? 0) + count)
    }
    if (!sums.size) return
    const max = Math.max(...sums.values())
    const cell = (size / bins) * block
    const gap = 2 // a thin gap keeps the squares apart, so the grid reads as bins
    ctx.globalAlpha = 0.9
    for (const [k, count] of sums) {
      const i = Math.floor(k / n)
      const j = k % n
      ctx.fillStyle = HEAT_STEPS[heatStep(count, max)]
      ctx.fillRect(i * cell + gap / 2, j * cell + gap / 2, cell - gap, cell - gap)
    }
  }, [bins, cells])

  return <canvas ref={ref} />
}

/** The heat legend: the solid steps side by side. */
export function Ramp() {
  return (
    <span className="ramp" aria-hidden="true">
      {HEAT_STEPS.map((c) => (
        <i key={c} style={{ background: c }} />
      ))}
    </span>
  )
}
