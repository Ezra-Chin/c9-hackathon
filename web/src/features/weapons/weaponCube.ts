// Adding up a gun's count cube (stats.weapons[gun].cube) under the Weapons tab's filters. Shared by the Weapons tab
// and the Playbook's weapon data layer, so both draw exactly the same heatmap for the same filters.

import type { Side, WeaponCube } from '../../lib/data'

/** Sum the heatmap cells that match the filters (0 = shooter spot, 1 = victim spot). */
export function heatCells(rows: WeaponCube['heat'][string] | undefined, player: string, side: Side | '', fbOnly: boolean, shooter: boolean) {
  const acc = new Map<string, [number, number, number]>()
  for (const [p, s, fb, w, i, j, n] of rows ?? []) {
    if ((player && p !== player) || (side && s !== side) || (fbOnly && !fb) || w !== (shooter ? 0 : 1)) continue
    const key = `${i},${j}`
    acc.set(key, [i, j, (acc.get(key)?.[2] ?? 0) + n])
  }
  return [...acc.values()]
}

/** Kills per nearest callout (where the shooter stood) on one map, top 8. */
export function topSpots(rows: WeaponCube['spots'], map: string, player: string, side: Side | '', fbOnly: boolean) {
  const by = new Map<string, { zone: string; count: number; fb: number }>()
  for (const [m, p, s, fb, at, n] of rows) {
    if (m !== map || (player && p !== player) || (side && s !== side) || (fbOnly && !fb)) continue
    const z = by.get(at) ?? { zone: at, count: 0, fb: 0 }
    by.set(at, { zone: at, count: z.count + n, fb: z.fb + (fb ? n : 0) })
  }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, 8)
}
