import type { GameFile, XY } from './types'

export type Layer = 'utility' | 'contact' | 'kills' | 'spike'
export type Selection =
  | { kind: 'cast'; round: number; id: number }
  | { kind: 'kill'; round: number; idx: number }
  | { kind: 'spike'; round: number; idx: number }
  | { kind: 'damage'; round: number }
  | { kind: 'result'; round: number }

export function sameSel(a: Selection | null, b: Selection): boolean {
  if (!a || a.kind !== b.kind || a.round !== b.round) return false
  if (a.kind === 'cast' && b.kind === 'cast') return a.id === b.id
  if ((a.kind === 'kill' || a.kind === 'spike') && (b.kind === 'kill' || b.kind === 'spike')) return a.idx === b.idx
  return true
}

/** Where on the map a selection sits (for the highlight ring). */
export function selectionXY(game: GameFile, sel: Selection | null): XY | null {
  if (!sel) return null
  const r = game.rounds.find((x) => x.n === sel.round)
  if (!r) return null
  switch (sel.kind) {
    case 'cast':
      return r.casts[sel.id]?.xy ?? null
    case 'kill':
      return r.kills[sel.idx]?.vxy ?? null
    case 'spike':
      return r.spike[sel.idx]?.xy ?? null
    case 'damage':
      return r.firstDamage?.vxy ?? null
    default:
      return null
  }
}


/** Round time of a selection (so clicking a story line can move the time slider). */
export function itemTime(game: GameFile, s: Selection): number | null {
  const r = game.rounds.find((x) => x.n === s.round)
  if (!r) return null
  if (s.kind === 'cast') return r.casts[s.id]?.t ?? null
  if (s.kind === 'kill') return r.kills[s.idx]?.t ?? null
  if (s.kind === 'spike') return r.spike[s.idx]?.t ?? null
  if (s.kind === 'damage') return r.firstDamage?.t ?? null
  return null
}
