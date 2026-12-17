// Draws one data layer (see layers.ts for what each kind shows and where its numbers come from).

import { useEffect, useState } from 'react'
import { Heatmap } from '../../components/Heatmap'
import { layerData, type LayerData } from './layers'
import type { Layer } from './types'

/** One data layer on the board's minimap: the heatmap and its top 3 spots, numbered. */
export function DataLayer({ layer, tone }: { layer: Layer; tone: number }) {
  const [data, setData] = useState<LayerData | null | undefined>(undefined)
  const key = JSON.stringify(layer)
  useEffect(() => {
    let live = true
    layerData(JSON.parse(key) as Layer).then((d) => live && setData(d))
    return () => {
      live = false
    }
  }, [key])
  if (!data) return null
  return (
    <div className="pb-layer" data-layer-tone={tone}>
      <Heatmap bins={data.heat.bins} cells={data.heat.cells} />
      {data.spots.map((s, i) => (
        <div key={`${i}-${s.label}`} className={`pb-layer-spot t${tone % 3}`} style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%` }} title={`${s.label}: ${Math.round(s.pct)}%`}>
          {i + 1}
        </div>
      ))}
    </div>
  )
}
