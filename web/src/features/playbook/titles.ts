// Short titles for boards and evidence made from Recon's stats (the coach can still rename a board).

import { mapName } from '../../lib/data'
import type { EvidenceIn } from './types'

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The part of "Kicker: sentence" that the stat already says, or null. Habit cards title their evidence
 *  "Utility setup: Vyse (Xeppaa) puts 69%…" with the stat starting with that same sentence. */
function repeatedBody(e: Pick<EvidenceIn, 'title' | 'stat'>): { kicker: string; body: string } | null {
  const i = e.title.indexOf(': ')
  if (i <= 0 || !e.stat) return null
  const body = e.title.slice(i + 2)
  return body && e.stat.startsWith(body) ? { kicker: e.title.slice(0, i), body } : null
}

/** The evidence card's heading: just the kicker ("Utility setup") when the stat below repeats the rest. */
export function evidenceHeading(e: Pick<EvidenceIn, 'title' | 'stat'>): string {
  return repeatedBody(e)?.kicker ?? e.title
}

/** A habit sentence as a board title: the claim without its numbers ("Cloud9's Operator is a defense-only weapon: 55 of
 *  55 Op kills…" -> "Cloud9's Operator is a defense-only weapon"), and "sets up Turret in the B site area" -> "Turret in B site". */
function shorten(t: string): string {
  const i = t.indexOf(': ')
  // only a sentence of 4+ words before the colon, with numbers after it ("Cloud9 on Haven: 5-3" stays)
  if (i > 0 && t.slice(0, i).split(/\s+/).length >= 4 && /\d/.test(t.slice(i + 2))) t = t.slice(0, i)
  return t.replace(/ sets up /, ' ').replace(/ in the (.+?) area\b/, ' in $1')
}

/** A new board's title from a piece of evidence: "Vyse (Xeppaa) puts 69% of Razorvine on defense in C site" (no
 *  "Utility setup:" kicker in front of a sentence, and no map: the board's meta line already names it). */
export function boardTitleFor(e: Pick<EvidenceIn, 'title' | 'stat'>, map?: string): string {
  const rep = repeatedBody(e)
  let t = shorten(rep && rep.body.length >= 12 ? rep.body : e.title)
  if (!map) return t
  const name = mapName(map)
  // "… in B site on Icebox defense" -> "… in B site on defense"
  t = t.replace(new RegExp(`\\s+on ${esc(name)} (attack|defense)$`, 'i'), ' on $1')
  // "… kills on Lotus, defense" / "… first kill on Lotus on defense" -> "… kills, defense"; a map named mid-sentence ("Best on Haven: 5-3") stays put
  return t.replace(new RegExp(`\\s+(on|in) ${esc(name)}(?=(\\s+on \\w+)?\\s*([,;][^:]*)?$)`, 'i'), '')
}
