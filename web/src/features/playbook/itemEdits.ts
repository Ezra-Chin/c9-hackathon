// Pure edits of board items: new ids, handle drags, switching a utility marker's agent / ability, rescaling for another map.

import { footprintOf, hasAngle, isPoint, isWhole, kitOf, mapScale, POINT_R, sizeFor, type SizeFields } from './abilities'
import type { Handle } from './Drawing'
import type { Item, UtilityItem, XY } from './types'

export const newId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
export const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** A utility marker with one of its handles dragged to `p` (minimap 0-1):
 *  'size'   the edge / end follows the pointer (radius = distance from the centre; walls and strips: half the length)
 *  'rotate' the marker turns to face the pointer, in 5° steps (Shift = free). Walls and strips look the same turned
 *           by 180°, so their angle stays within -90..90 like the slider; cones go all the way round. */
export function handled(it: UtilityItem, handle: Handle, start: XY, p: XY, free: boolean): UtilityItem {
  const dx = p[0] - it.x
  const dy = p[1] - it.y
  if (handle === 'size') {
    // grows / shrinks by how much further from the centre the pointer is than where the drag started
    const grow = Math.hypot(dx, dy) - Math.hypot(start[0] - it.x, start[1] - it.y)
    return { ...it, radius: Math.min(Math.max(it.radius + grow, 0.004), 1.5) }
  }
  let a = (Math.atan2(dy, dx) * 180) / Math.PI
  if (!free) a = Math.round(a / 5) * 5
  if (it.arc == null) a = ((((a + 90) % 180) + 180) % 180) - 90
  return { ...it, angle: Math.round(a * 10) / 10 }
}

/** Size fields without the undefined ones (so a placed marker doesn't save `width: null` etc.). */
export function withoutEmpty(s: SizeFields): SizeFields {
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) as SizeFields
}

/** A utility marker switched to another agent: their first ability (or back to a generic marker with the same footprint). */
export function withAgent(it: UtilityItem, agent: string, map: string): Partial<UtilityItem> {
  if (!agent || !kitOf(agent).length) return { agent: undefined, ability: undefined, ...sizeFor(undefined, it.util, map) }
  return withAbility(it, agent, kitOf(agent)[0].id, map)
}

/** A utility marker switched to another ability: its footprint and real size on this map (angle kept). */
export function withAbility(it: UtilityItem, agent: string, ability: string, map: string): Partial<UtilityItem> {
  const util = footprintOf(ability)
  const size = sizeFor(ability, util, map)
  return { agent, ability, util, ...size, angle: hasAngle({ util, ability, ...size }) ? (it.angle ?? 0) : undefined }
}

/** Every utility marker resized for another map (sizes are metres in game, and each minimap has its own scale). */
export function rescaled(items: Item[], from: string, to: string): Item[] {
  const k = mapScale(to) / mapScale(from)
  if (k === 1) return items
  return items.map((it) =>
    it.kind !== 'utility' || isWhole(it.ability) || (isPoint(it.ability) && it.radius === POINT_R)
      ? it
      : { ...it, radius: it.radius * k, ...(it.width != null ? { width: it.width * k } : {}) },
  )
}
