// The numbered top-spot pins on a map page minimap (1 = most). Pins that would overlap are nudged apart
// (spreadPins), using the minimap's drawn width so the gap is one pin plus a hair of air at any size.

import { useEffect, useRef, useState } from 'react'
import { spreadPins } from '../../lib/calloutLayout'

const PIN = 22 + 4 + 4 // .spot-num (insights.css) incl. its 2px outline, plus 4px of air

export function SpotPins({ spots }: { spots: { key: string; x: number; y: number }[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const at = spreadPins(
    spots.map((s) => [s.x, s.y]),
    width ? PIN / width : 0,
  )
  return (
    <div ref={ref} className="spot-pins">
      {spots.map((s, i) => (
        <div key={s.key} className="spot-num" style={{ left: `${at[i][0] * 100}%`, top: `${at[i][1] * 100}%` }}>
          {i + 1}
        </div>
      ))}
    </div>
  )
}
