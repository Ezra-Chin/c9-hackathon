// Ranking the Overview's habit cards by how much evidence is behind them (the same idea as the API's key findings,
// pipeline/queries/insights.py): a card's score = how surprising its number is against a baseline (|z| of a
// one-proportion test, capped at 6) x the size of the gap. Weak cards (not significant, or a small sample) are
// shown last and marked, so "Best on Fracture 2-1" can never be the first thing a coach reads.

export interface Evidence {
  score: number
  weak: boolean
}

/** |z| for k of n against a baseline rate p0 (0-1). */
export function zScore(k: number, n: number, p0: number): number {
  if (n <= 0 || p0 <= 0 || p0 >= 1) return 0
  return Math.abs(k - n * p0) / Math.sqrt(n * p0 * (1 - p0))
}

/** Evidence for k of n vs a baseline p0 (0-1); weak when |z| < 2 (about p > 0.05) or n < minN. */
export function evidence(k: number, n: number, p0: number, minN: number): Evidence {
  const z = Math.min(6, zScore(k, n, p0))
  const gapPts = n ? Math.abs((100 * k) / n - 100 * p0) : 0
  return { score: z * (0.5 + gapPts / 20), weak: z < 2 || n < minN }
}

export const WEAK_EVIDENCE: Evidence = { score: 0, weak: true }
