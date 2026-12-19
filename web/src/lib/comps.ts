// A team comp's record line, shared by the Maps tab cards and the map page.

import { ofText } from './text'

/** One comp's line, the same on the Maps tab and the map page: "5 of 8 maps · 3-2". */
export function compText(c: { count: number; won: number }, played: number) {
  return `${ofText(c.count, played, 'map')} · ${c.won}-${c.count - c.won}`
}
