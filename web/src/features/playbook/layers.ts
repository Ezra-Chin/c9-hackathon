// Data layers (the data side; DataLayers.tsx draws them): a board's evidence redrawn UNDER the coach's drawing, from the same local API answers (and the same
// adding-up code) as the tab it came from, so the layer shows exactly what the coach saw when they added it:
//   utility       -> the Utility tab's heatmap + top spots (team / map / agent / ability / side / round type / games)
//   weapon        -> the Weapons tab's kill heatmap (gun / player / side / first kills only / shooter or victim spot)
//   first_contact -> the Maps tab's first kill (or first death) heatmap + top zones (side / round type / patches)
// The opacity slider on the board fades all layers together (boards.layer_opacity).

import { MAPS, loadStats, loadUtility, type HeatmapBins, type StatsFile } from '../../lib/data'
import { firstContactByType, statsView } from '../../lib/patchViews'
import { scopedSummary } from '../utility/utilityScope'
import { heatCells, topSpots } from '../weapons/weaponCube'
import type { Layer } from './types'

export interface LayerData {
  heat: HeatmapBins
  /** top spots, numbered on the map (position = the spot / callout) */
  spots: { label: string; x: number; y: number; pct: number }[]
}

/** ?patches= value -> the patch selection statsView() wants (null = all patches). */
const patchSel = (raw: string) => (!raw ? null : raw === 'none' ? new Set<string>() : new Set(raw.split(',')))

// statsView() adds up per-patch slices (a few ms per team); keep the result per team + patch selection
const statsCache = new Map<string, Promise<StatsFile | null>>()
function stats(team: string, patches: string) {
  const key = `${team}|${patches}`
  if (!statsCache.has(key)) statsCache.set(key, loadStats(team).then((s) => (s ? statsView(s, patchSel(patches)) : null)))
  return statsCache.get(key)!
}

/** Work out one layer's heatmap + spots (null = no data for it any more, e.g. after a rebuilt database). */
export async function layerData(layer: Layer): Promise<LayerData | null> {
  const mapRef = MAPS[layer.map]
  if (layer.kind === 'utility') {
    const u = await loadUtility(layer.team, layer.file)
    if (!u) return null
    const rt = layer.round_type
    const s = layer.games
      ? scopedSummary(u, new Set(layer.games), layer.ability, layer.side, rt, mapRef)
      : (rt === 'all' ? u.abilities : (u.by_round_type?.[rt] ?? {}))[layer.ability]?.[layer.side]
    if (!s) return null
    return { heat: s.heatmap, spots: s.spots.slice(0, 3).map((p) => ({ label: p.label, x: p.x, y: p.y, pct: p.pct })) }
  }
  const st = await stats(layer.team, layer.patches)
  if (!st) return null
  if (layer.kind === 'weapon') {
    const block = st.weapons?.[layer.gun]
    if (!block) return null
    const cells = heatCells(block.cube.heat[layer.map], layer.player, layer.side, layer.fb, layer.pos !== 'victim')
    const spots = topSpots(block.cube.spots, layer.map, layer.player, layer.side, layer.fb)
    const total = spots.reduce((n, z) => n + z.count, 0)
    return {
      heat: { bins: block.maps[layer.map]?.heatmap.bins ?? st.settings?.heatmap_bins ?? 40, cells },
      // spots are callout names: put the number on the callout
      spots: spots
        .slice(0, 3)
        .flatMap((z) => {
          const c = mapRef?.callouts.find((x) => x.name === z.zone)
          return c && layer.pos !== 'victim' ? [{ label: z.zone, x: c.x, y: c.y, pct: total ? (100 * z.count) / total : 0 }] : []
        }),
    }
  }
  const fc = firstContactByType(st, patchSel(layer.patches), layer.round_type ?? 'all', layer.map)?.[layer.side]
  if (!fc) return null
  const zones = (layer.which === 'fk' ? fc.fk_zones : fc.fd_zones) ?? []
  return {
    heat: layer.which === 'fk' ? fc.fk_heatmap : fc.fd_heatmap,
    spots: zones.slice(0, 3).map((z) => ({ label: z.zone, x: z.x, y: z.y, pct: z.pct ?? 0 })),
  }
}

/** "Utility heatmap · Cypher Trapwire, defense" — what the layer toggle says it draws. */
export function layerLabel(layer: Layer): string {
  if (layer.kind === 'utility') return 'utility heatmap + top spots'
  if (layer.kind === 'weapon') return `${layer.pos === 'victim' ? 'victim' : 'shooter'} heatmap + top spots`
  return `${layer.which === 'fk' ? 'first kill' : 'first death'} heatmap + top zones`
}
