import { titleCase } from '../../lib/data'

// GRID's kill / damage sources are lowercase ids ("bulldog", "tour-de-force", "hunter's-fury"): Title Case covers
// guns and most abilities; these are the in-game spellings Title Case gets wrong.
const SPECIAL: Record<string, string> = {
  'tour-de-force': 'Tour de Force',
  'frag-ment': 'FRAG/ment',
  unknown: 'unknown weapon',
}

/** A gun or ability as the game writes it: "bulldog" -> "Bulldog", "frag-ment" -> "FRAG/ment". */
export const weaponName = (w: string | null | undefined) => (!w ? 'unknown weapon' : (SPECIAL[w] ?? titleCase(w)))
