// Callout labels as an HTML overlay on a minimap (Utility, Match Utility, Operator); see calloutLayout.ts.

import { useLayoutEffect, useRef, useState } from 'react'
import { layoutCallouts, type CalloutPos } from '../lib/calloutLayout'

/** HTML overlay version (Utility, Match Utility, Operator minimaps). Measures the minimap's width. */
export function CalloutLabels({ callouts }: { callouts: CalloutPos[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current?.parentElement
    if (!el) return
    const update = () => setWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const font = width && width < 520 ? 10 : 10.5
  return (
    <div ref={ref} className="callout-layer">
      {layoutCallouts(callouts, width, font).map((c) => (
        <div key={c.name} className="callout" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, fontSize: font }}>
          {c.name.toUpperCase()}
        </div>
      ))}
    </div>
  )
}
