// Small shared text helpers for UI copy.

const IRREGULAR: Record<string, string> = { match: 'matches', defense: 'defenses', series: 'series' }

/** "1 match", "3 matches", "1 kill", "12 kills". Pass `many` for irregular words not in the list. */
export function plural(n: number, one: string, many?: string): string {
  const word = n === 1 ? one : (many ?? IRREGULAR[one] ?? (/(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`))
  return `${n.toLocaleString('en-US')} ${word}`
}

/** Just the word: pluralWord(1, 'map') = 'map', pluralWord(2, 'map') = 'maps'. */
export function pluralWord(n: number, one: string, many?: string): string {
  return plural(n, one, many).replace(/^\S+ /, '')
}

/** 3667 -> "3,667". Use for every count shown on screen. */
export function num(n: number): string {
  return n.toLocaleString('en-US')
}

/** The one way to write a count out of a total: ofText(7, 15) = "7 of 15", ofText(7, 15, 'round') = "7 of 15 rounds". */
export function ofText(k: number, n: number, one?: string, many?: string): string {
  return one ? `${num(k)} of ${plural(n, one, many)}` : `${num(k)} of ${num(n)}`
}

/** An event name split into its parts: "VCT Americas - Stage 2 2025" -> ["VCT Americas", "Stage 2 2025"] (for <Facts>). */
export function eventParts(event: string): string[] {
  return event.split(/\s+[-–]\s+/).filter(Boolean)
}
