// Python's round(x, nd) in the browser: round half to even on the exact binary value. The pipeline works out
// every % and rate with Python's round(); when the website rebuilds them from summed counts (patch filter,
// match scope) this gives the same digits (JS Math.round rounds 56.25 up to 56.3, Python gives 56.2).

export function pyRound(x: number, nd = 0): number {
  if (!Number.isFinite(x)) return x
  // the exact decimal expansion of the double (toFixed is exact up to 100 digits)
  const s = Math.abs(x).toFixed(Math.min(100, nd + 60))
  const [ip, fp = ''] = s.split('.')
  const digits = ip + fp.slice(0, nd)
  const rest = fp.slice(nd)
  const last = Number(digits[digits.length - 1])
  const up = rest[0] > '5' || (rest[0] === '5' && (/[1-9]/.test(rest.slice(1)) || last % 2 === 1))
  const r = (Number(digits) + (up ? 1 : 0)) / 10 ** nd
  return x < 0 ? -r : r
}

/** Python pct(): round(100 * a / b, 1), null when b is 0. */
export const pyPct = (a: number, b: number) => (b ? pyRound((100 * a) / b, 1) : null)
