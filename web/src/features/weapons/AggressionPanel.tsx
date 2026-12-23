// Weapons tab → "Timing and aggression": for the chosen gun, how each player's kills split over Early / Mid / Late
// (0-20 s / 20-40 s / 40 s+) and how many were Forward ("aggressive" in the data: shot from further forward than the
// league's median kill with that gun on that map and side; pipeline/queries/aggression.py) or Deep. Three levels:
//   1. "The read": one plain sentence each ("Jett (OXY) plays the Op from deep spots on Haven defense, more often in the
//      first 20s than most players."; the counts in its tooltip), from the strongest player x spot rows on the chosen
//      map, else from player-level numbers;
//   2. per player on every map (enough kills for a real read), each next to its league baseline;
//   3. on the chosen map: the whole team, each player (these add up to the team), then per player x spot.
// Follows the page's player / side / first-kills filters and the patch filter (the cube is per patch).

import { mapName, pctText, type Side, type WeaponBlock } from '../../lib/data'
import { AgentWho, SampleWarn } from '../../components/ui'
import { plural, pluralWord } from '../../lib/text'

const MIN_SPOT_KILLS = 3 // a player x spot row needs this many kills
const MIN_READ_KILLS = 5 // ... and this many to become a sentence
const MIN_PLAYER_KILLS = 8 // a player-level row (all maps) needs this many kills
const LEAN = 65 // % aggressive (or passive) before a spot / player is called aggressive (passive)
const SIDE_WORD: Record<Side, string> = { defender: 'defense', attacker: 'attack' }
const SHORT: Record<string, string> = { operator: 'Op' }

interface Row {
  player: string
  side: Side
  map: string
  spot: string
  kills: number
  t: number[]
  agg: number
  pas: number
  /** league timing share expected for this row's kills (weighted by its kills per map), per bucket, % */
  lt?: (number | null)[]
}

type Props = {
  gun: string
  o: WeaponBlock
  map: string
  player: string
  side: Side | ''
  fbOnly: boolean
  whoOf: (pid: string) => string | undefined
  nameOf: (pid: string) => string
}

const aggPct = (r: Row) => (r.agg + r.pas ? (100 * r.agg) / (r.agg + r.pas) : null)
// judged on the whole percent, so a team row of 11 of 17 (64.7%) and its main player's 10 of 15 (66.7%) get the same word
const styleOf = (r: Row) => {
  const p = aggPct(r)
  const a = p == null ? null : Math.round(p)
  return a == null ? 'unknown' : a >= LEAN ? 'aggressive' : a <= 100 - LEAN ? 'passive' : 'mixed'
}

export function AggressionPanel({ gun, o, map, player, side, fbOnly, whoOf, nameOf }: Props) {
  const G = gun.charAt(0).toUpperCase() + gun.slice(1)
  const g = SHORT[gun] ?? G
  const labels = o.timing.map((t) => t.label)
  const cube = o.cube.agg ?? []
  const blank = (p: string, s: Side, mk: string, spot: string): Row => ({ player: p, side: s, map: mk, spot, kills: 0, t: labels.map(() => 0), agg: 0, pas: 0 })
  const add = (r: Row, ti: number, a: number, n: number) => {
    r.kills += n
    r.t[ti] += n
    if (a === 1) r.agg += n
    else if (a === 0) r.pas += n
  }

  const bySpot = new Map<string, Row>() // chosen map: player x side x spot
  const byPlayer = new Map<string, Row>() // every map: player x side
  const byPlayerMap = new Map<string, Row>() // player x side x map (all spots)
  const perMap = new Map<string, Map<string, number>>() // player|side -> map -> kills (for the league timing weights)
  const sideTot: Record<Side, Row> = { attacker: blank('', 'attacker', map, ''), defender: blank('', 'defender', map, '') }
  for (const [mk, p, s, fb, spot, ti, a, n] of cube) {
    if ((player && p !== player) || (side && s !== side) || (fbOnly && !fb)) continue
    const pk = `${p}|${s}`
    if (!byPlayer.has(pk)) byPlayer.set(pk, blank(p, s, '', ''))
    add(byPlayer.get(pk)!, ti, a, n)
    const pm = perMap.get(pk) ?? new Map<string, number>()
    pm.set(mk, (pm.get(mk) ?? 0) + n)
    perMap.set(pk, pm)
    const pmk = `${p}|${s}|${mk}`
    if (!byPlayerMap.has(pmk)) byPlayerMap.set(pmk, blank(p, s, mk, ''))
    add(byPlayerMap.get(pmk)!, ti, a, n)
    if (mk !== map) continue
    add(sideTot[s], ti, a, n)
    const sk = `${p}|${s}|${spot}`
    if (!bySpot.has(sk)) bySpot.set(sk, blank(p, s, mk, spot))
    add(bySpot.get(sk)!, ti, a, n)
  }
  // league timing baseline for a set of kills: every team's timing share on the same maps and side, weighted by
  // how many of these kills came on each map
  const leagueTiming = (s: Side, maps: Map<string, number>) =>
    labels.map((_, i) => {
      let acc = 0
      let w = 0
      for (const [mk, n] of maps) {
        const l = o.league?.[mk]?.[s]
        if (!l || !l.kills) continue
        acc += (n * (100 * l.timing[i])) / l.kills
        w += n
      }
      return w ? acc / w : null
    })
  for (const [pk, r] of byPlayer) r.lt = leagueTiming(r.side, perMap.get(pk)!)
  for (const r of [...bySpot.values(), ...byPlayerMap.values()]) r.lt = leagueTiming(r.side, new Map([[r.map, 1]]))
  for (const s of ['attacker', 'defender'] as Side[]) sideTot[s].lt = leagueTiming(s, new Map([[map, 1]]))

  const spots = [...bySpot.values()].filter((r) => r.spot && r.kills >= MIN_SPOT_KILLS).sort((a, b) => b.kills - a.kills)
  const players = [...byPlayer.values()].filter((r) => r.kills >= MIN_PLAYER_KILLS).sort((a, b) => b.kills - a.kills)
  const total = sideTot.attacker.kills + sideTot.defender.kills
  // each player's kills on the chosen map (every spot): they add up to the whole-team rows, and they're the rows the
  // read quotes ("Pearl · Forward · defense  10 of 15 kills" = OXY's 15 of the team's 17); one player = the team row
  const mapPlayers = [...byPlayerMap.values()].filter((r) => r.map === map).sort((a, b) => b.kills - a.kills)
  const showMapPlayers = new Set(mapPlayers.map((r) => r.player)).size > 1
  const killWord = fbOnly ? `${g} first kill` : `${g} kill` // singular: plural(n, killWord)

  // the timing bucket that stands out against the league (5+ points above it, 3+ kills), else the biggest one
  const peak = (r: Row) => {
    const shares = r.t.map((n) => (100 * n) / r.kills)
    let i = shares.indexOf(Math.max(...shares))
    let best = 5
    let standout = false
    shares.forEach((sh, j) => {
      const l = r.lt?.[j]
      if (l != null && sh - l > best && r.t[j] >= 3) {
        best = sh - l
        i = j
        standout = true
      }
    })
    return { i, standout }
  }
  // how much a row says: distance from the league's 50/50 split, weighted by sample (~ a z-score)
  const lean = (r: Row) => {
    const a = aggPct(r)
    return a == null ? 0 : (Math.abs(a - 50) / 50) * Math.sqrt(r.agg + r.pas)
  }
  const killNoun = fbOnly ? 'first kill' : 'kill' // singular: plural(n, killNoun)
  // when the kills come: the biggest bucket if it holds more than half, else a bucket that stands out against the
  // league, else nothing
  const whenText = (r: Row) => {
    const big = r.t.indexOf(Math.max(...r.t))
    if (2 * r.t[big] > r.kills) return `mostly ${timePhrase(labels, big)}`
    const { i, standout } = peak(r)
    return standout ? `more often ${timePhrase(labels, i)} than most players` : ''
  }
  // one plain sentence per read: "Jett (OXY) takes forward Op fights on Pearl defense, mostly after 40s."; the
  // counts behind it in the tooltip
  const readLine = (r: Row) => {
    const st = styleOf(r)
    const what = fbOnly
      ? { aggressive: `gets ${g} first kills from forward spots`, passive: `gets ${g} first kills from deep spots`, mixed: `gets ${g} first kills from forward and deep spots`, unknown: `gets ${g} first kills` }[st]
      : { aggressive: `takes forward ${g} fights`, passive: `plays the ${g} from deep spots`, mixed: `plays the ${g} from forward and deep spots`, unknown: `gets ${g} kills` }[st]
    const where = `${r.spot ? ` at ${r.spot}` : ''} on ${r.map ? `${mapName(r.map)} ` : ''}${SIDE_WORD[r.side]}`
    const when = whenText(r)
    const tip = [spotCounts(r, st, killNoun), ...labels.map((lab, i) => `${timeWord(labels, i)} (${lab}): ${r.t[i]} of ${r.kills}, most players ${pctText(r.lt?.[i])}`)].join('\n')
    return (
      <>
        {r.player && <AgentWho agent={whoOf(r.player)} player={nameOf(r.player)} size={22} />}
        <span className="aggr-say" title={tip}>
          {r.player ? '' : 'The team '}
          {what}
          {where}
          {when && `, ${when}`}.
        </span>
        <span className="aggr-count dim small">{plural(r.kills, killNoun)}</span>
      </>
    )
  }
  // the read: the clearest rows among (spot on this map) / (player on one map) / (player on every map), at most
  // one per player x side x map, the most telling first; mixed rows only if nothing clearer exists
  const cands = [
    ...spots.filter((r) => r.kills >= MIN_READ_KILLS),
    ...[...byPlayerMap.values()].filter((r) => r.kills >= MIN_READ_KILLS),
    ...players,
  ].sort((a, b) => Number(styleOf(a) === 'mixed') - Number(styleOf(b) === 'mixed') || lean(b) - lean(a))
  const reads: Row[] = []
  for (const r of cands) {
    if (reads.length >= 3) break
    if (reads.some((x) => x.player === r.player && x.side === r.side && (x.map === r.map || !x.map || !r.map))) continue
    reads.push(r)
  }

  const info =
    `Forward = shot from further forward than the league's median ${G} kill on that map and side; Deep = further back. ` +
    `${labels.map((lab, i) => `${timeWord(labels, i)} = ${lab}`).join(', ')} after barriers drop. ` +
    `Tick on the bar = every team's split. Spot = nearest callout to the shooter.`
  return (
    <section className="section">
      <div className="section-head">
        <h2>
          Timing and aggression: {G}{' '}
          <span className="info-tip" tabIndex={0} title={info} aria-label={info}>
            i
          </span>
        </h2>
        <TimeLegend labels={labels} />
      </div>
      {reads.length > 0 && (
        <div className="card read aggr-reads">
          <div className="eyebrow">The read</div>
          {reads.map((r) => (
            <div key={`${r.player}|${r.side}|${r.map}|${r.spot}`} className="aggr-read">
              {readLine(r)}
            </div>
          ))}
        </div>
      )}

      {players.length > 0 && (
        <div className="card list-card aggr-card">
          <h3 className="sub-h">Per player, every map</h3>
          {players.map((r) => (
            <AggrRow key={`${r.player}|${r.side}`} r={r} labels={labels} agent={whoOf(r.player)} name={nameOf(r.player)} where={SIDE_WORD[r.side]} noun={killNoun} />
          ))}
        </div>
      )}

      <div className="card list-card aggr-card">
        <h3 className="sub-h">
          On {mapName(map)} <span className="dim small">· {plural(total, killWord)}</span>
        </h3>
        {total === 0 ? (
          <div className="dim small">
            No {pluralWord(0, killWord)} on {mapName(map)} with these filters.
          </div>
        ) : (
          <>
            {(['defender', 'attacker'] as Side[])
              .filter((s) => sideTot[s].kills > 0)
              .map((s) => (
                <AggrRow key={s} r={sideTot[s]} labels={labels} name="Whole team" where={SIDE_WORD[s]} noun={killNoun} />
              ))}
            {showMapPlayers &&
              mapPlayers.map((r) => (
                <AggrRow key={`${r.player}|${r.side}`} r={r} labels={labels} agent={whoOf(r.player)} name={nameOf(r.player)} where={SIDE_WORD[r.side]} noun={killNoun} />
              ))}
            {spots.length > 0 && <div className="aggr-group">By spot</div>}
            {spots.map((r) => (
              <AggrRow key={`${r.player}|${r.side}|${r.spot}`} r={r} labels={labels} agent={whoOf(r.player)} name={nameOf(r.player)} where={`${r.spot} · ${SIDE_WORD[r.side]}`} noun={killNoun} />
            ))}
          </>
        )}
      </div>
    </section>
  )
}

const STYLE_WORD: Record<ReturnType<typeof styleOf>, string> = { aggressive: 'Forward', passive: 'Deep', mixed: 'Mixed', unknown: 'No spot' }
const TIME_WORDS = ['Early', 'Mid', 'Late']
/** Early / Mid / Late for the usual three buckets, else the bucket's own label */
const timeWord = (labels: string[], i: number) => (labels.length === 3 ? TIME_WORDS[i] : labels[i])
/** "in the first 20s" / "at 20-40s" / "after 40s" (from the bucket labels "0-20s", "20-40s", "40s+") */
function timePhrase(labels: string[], i: number) {
  const lab = labels[i] ?? ''
  const m0 = /^0-(\d+)s$/.exec(lab)
  if (m0) return `in the first ${m0[1]}s`
  const mPlus = /^(\d+)s\+$/.exec(lab)
  if (mPlus) return `after ${mPlus[1]}s`
  return `at ${lab}`
}
/** Deep / forward kills as counts out of the kills with a known spot: "8 of 10 kills from deep spots". */
function spotCounts(r: Row, st: ReturnType<typeof styleOf>, noun: string) {
  const known = r.agg + r.pas
  const of = known === r.kills ? plural(r.kills, noun) : `${known} with a known spot`
  if (st === 'aggressive') return `${r.agg} of ${of} from a forward spot`
  if (st === 'passive') return `${r.pas} of ${of} from a deep spot`
  if (st === 'mixed') return `${r.pas} of ${of} deep, ${r.agg} forward`
  return `no known spot for ${r.kills === 1 ? 'this' : 'these'} ${plural(r.kills, noun)}`
}

function TimeLegend({ labels }: { labels: string[] }) {
  return (
    <span className="aggr-legend dim small">
      {labels.map((lab, i) => (
        <span key={lab} title={lab}>
          <i className={`tseg t${i}`} /> {timeWord(labels, i)}
        </span>
      ))}
      <span>
        <i className="tick-key" /> most players
      </span>
    </span>
  )
}

const FEW_KILLS = 10

/** Whole-number % shares that add up to 100 (largest remainder): 1/1/1 of 3 -> 34/33/33, not 33/33/33. */
function wholeShares(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0)
  if (!total) return counts.map(() => 0)
  const exact = counts.map((n) => (100 * n) / total)
  const out = exact.map(Math.floor)
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  const missing = 100 - out.reduce((a, b) => a + b, 0)
  for (let k = 0; k < missing; k++) out[order[k][1]]++
  return out
}

function AggrRow({ r, labels, agent, name, where, noun }: { r: Row; labels: string[]; agent?: string; name: string; where: string; noun: string }) {
  const st = styleOf(r)
  const known = r.agg + r.pas
  const shown = wholeShares(r.t)
  const tagTip =
    st === 'unknown'
      ? `no known spot for ${r.kills === 1 ? 'this' : 'these'} ${plural(r.kills, noun)}`
      : `${r.agg} of ${known} forward, ${r.pas} deep` + (known < r.kills ? ` (${r.kills - known} without a known spot)` : '')
  return (
    <div className="aggr-row">
      <span className="aggr-who">
        {agent ? <AgentWho agent={agent} player={name} size={22} /> : <b>{name}</b>}
        <span className="dim small">· {where}</span>
      </span>
      <span className="aggr-n">
        {plural(r.kills, noun)}
        {r.kills < FEW_KILLS && <SampleWarn>few kills</SampleWarn>}
      </span>
      <span
        className="tbar-wrap"
        title={labels.map((lab, i) => `${timeWord(labels, i)} (${lab}): ${r.t[i]} of ${r.kills} · most players ${pctText(r.lt?.[i])}`).join('\n')}
      >
        <span className="tbar">
          {r.t.map((n, i) => (
            <span key={i} className={`tseg t${i}`} style={{ width: `${(100 * n) / r.kills}%` }}>
              {n && (100 * n) / r.kills >= 15 ? `${shown[i]}%` : ''}
            </span>
          ))}
        </span>
        {/* the league's cumulative timing shares as ticks: where its early | mid | late boundaries fall */}
        {r.lt?.slice(0, -1).map((_, i) => (
          <span key={i} className="tbar-tick" style={{ left: `${r.lt!.slice(0, i + 1).reduce<number>((x, y) => x + (y ?? 0), 0)}%` }} />
        ))}
      </span>
      <span className={`style-tag ${st}`} title={tagTip}>
        {STYLE_WORD[st]}
      </span>
    </div>
  )
}
