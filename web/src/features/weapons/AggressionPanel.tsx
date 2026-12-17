// Weapons tab → "Timing and aggression": for the chosen gun, how each player's kills split over 0-20 s / 20-40 s /
// 40 s+ and how many were aggressive (shot from further forward than the league's median kill with that gun on that
// map and side; pipeline/queries/aggression.py). Three levels:
//   1. "The read": brief-style sentences ("Jett (OXY) holds aggressive angles at B Main on Pearl: 70% of Op kills
//      0-20s"), from the strongest player x spot rows on the chosen map, else from player-level numbers;
//   2. per player on every map (enough kills for a real read), each next to its league baseline;
//   3. per player x spot on the chosen map.
// Follows the page's player / side / first-kills filters and the patch filter (the cube is per patch).

import { mapName, pctText, type Side, type WeaponBlock } from '../../lib/data'
import { AgentWho, SampleWarn } from '../../components/ui'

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
const styleOf = (r: Row) => {
  const a = aggPct(r)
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
  const killWord = fbOnly ? `${g} first kills` : `${g} kills`

  // the timing bucket that stands out against the league (5+ points above it, 3+ kills), else the biggest one
  const peak = (r: Row) => {
    const shares = r.t.map((n) => (100 * n) / r.kills)
    let i = shares.indexOf(Math.max(...shares))
    let best = 5
    shares.forEach((sh, j) => {
      const l = r.lt?.[j]
      if (l != null && sh - l > best && r.t[j] >= 3) {
        best = sh - l
        i = j
      }
    })
    return i
  }
  // how much a row says: distance from the league's 50/50 split, weighted by sample (~ a z-score)
  const lean = (r: Row) => {
    const a = aggPct(r)
    return a == null ? 0 : (Math.abs(a - 50) / 50) * Math.sqrt(r.agg + r.pas)
  }
  const sentence = (r: Row, where: string) => {
    const i = peak(r)
    const st = styleOf(r)
    const a = aggPct(r)
    const verb = st === 'aggressive' ? 'holds aggressive angles' : st === 'passive' ? 'plays passive, deep angles' : 'mixes aggressive and passive angles'
    const l = r.lt?.[i]
    return (
      <>
        <b>
          {nameOf(r.player)} {verb} {where}
        </b>
        : {pctText((100 * r.t[i]) / r.kills)} of {killWord} {labels[i]}
        {l != null && <span className="dim"> (league {pctText(l)})</span>}, {pctText(st === 'passive' && a != null ? 100 - a : a)}{' '}
        {st === 'passive' ? 'passive' : 'aggressive'} (n = {r.kills}, {SIDE_WORD[r.side]}).
      </>
    )
  }
  // the read: the clearest rows among (spot on this map) / (player on one map) / (player on every map), at most
  // one per player x side x map, the most telling first; mixed rows only if nothing clearer exists
  const where = (r: Row) => (r.spot ? `at ${r.spot} on ${mapName(r.map)}` : r.map ? `on ${mapName(r.map)}` : 'on every map')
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

  return (
    <section className="section">
      <div className="section-head">
        <h2>Timing and aggression: {G}</h2>
        <span className="dim">aggressive = shot from further forward than the league's median {G} kill on that map and side</span>
      </div>
      {reads.length > 0 && (
        <div className="card read aggr-reads">
          <div className="eyebrow">The read</div>
          {reads.map((r) => (
            <p key={`${r.player}|${r.side}|${r.map}|${r.spot}`}>{sentence(r, where(r))}</p>
          ))}
        </div>
      )}

      {players.length > 0 && (
        <div className="card list-card aggr-card">
          <h3 className="sub-h">Per player, every map</h3>
          <AggrHead labels={labels} />
          {players.map((r) => (
            <AggrRow key={`${r.player}|${r.side}`} r={r} labels={labels} agent={whoOf(r.player)} name={nameOf(r.player)} where={SIDE_WORD[r.side]} />
          ))}
        </div>
      )}

      <div className="card list-card aggr-card">
        <h3 className="sub-h">
          Per spot on {mapName(map)}{' '}
          <span className="dim small">
            · {total} {killWord} · spot = nearest callout to the shooter
          </span>
        </h3>
        {total === 0 ? (
          <div className="dim small">
            No {killWord} on {mapName(map)} with these filters.
          </div>
        ) : (
          <>
            <AggrHead labels={labels} />
            {(['defender', 'attacker'] as Side[])
              .filter((s) => sideTot[s].kills > 0)
              .map((s) => (
                <AggrRow key={s} r={sideTot[s]} labels={labels} name={`All ${SIDE_WORD[s]}`} where={`whole team on ${mapName(map)}`} />
              ))}
            {spots.length === 0 && <div className="dim small">No player has {MIN_SPOT_KILLS}+ kills from one spot here.</div>}
            {spots.map((r) => (
              <AggrRow key={`${r.player}|${r.side}|${r.spot}`} r={r} labels={labels} agent={whoOf(r.player)} name={nameOf(r.player)} where={`${r.spot} · ${SIDE_WORD[r.side]}`} />
            ))}
            {spots.length > 0 && spots[0].kills < 10 && (
              <p className="dim small">
                <SampleWarn>small sample</SampleWarn> spots with fewer than 10 kills are hints, not habits.
              </p>
            )}
          </>
        )}
      </div>
      <p className="footnote">
        <b>Aggressive vs passive:</b> for every kill we measure how far forward the shooter stood between the two spawns (distance from their own spawn ÷
        distance from both spawns, valorant-api.com spawn callouts). A kill is <i>aggressive</i> if that is further forward than the median {G} kill by every
        team on the same map and side (all patches), <i>passive</i> otherwise, so the league is 50/50 by definition and a player's share says how far up
        they play compared with everyone else. A player or spot is called aggressive / passive when {LEAN}%+ of its kills are. Timing = seconds after the
        barriers drop; the league timing (ticks on the bars) is every team's {G} kills on the same maps and side, weighted by this player's kills per map.
        Spot rows need {MIN_SPOT_KILLS}+ kills, player rows {MIN_PLAYER_KILLS}+, sentences {MIN_READ_KILLS}+. Agent icon = the player's most-played agent (the same as the Players tab).
      </p>
    </section>
  )
}

function AggrHead({ labels }: { labels: string[] }) {
  return (
    <div className="aggr-row aggr-headrow dim small">
      <span>Player · where</span>
      <span>Kills</span>
      <span>{labels.join(' / ')} (tick = league)</span>
      <span>Aggressive</span>
      <span>Style</span>
    </div>
  )
}

function AggrRow({ r, labels, agent, name, where }: { r: Row; labels: string[]; agent?: string; name: string; where: string }) {
  const st = styleOf(r)
  const known = r.agg + r.pas
  return (
    <div className="aggr-row">
      <span>
        {agent ? <AgentWho agent={agent} player={name} size={22} /> : <b>{name}</b>}
        <span className="dim small"> · {where}</span>
      </span>
      <span>{r.kills}</span>
      <span className="tbar-wrap" title={labels.map((lab, i) => `${lab}: ${r.t[i]} (${pctText((100 * r.t[i]) / r.kills)}; league ${pctText(r.lt?.[i])})`).join(', ')}>
        <span className="tbar">
          {r.t.map((n, i) => (
            <span key={i} className={`tseg t${i}`} style={{ width: `${(100 * n) / r.kills}%` }}>
              {n && (100 * n) / r.kills >= 12 ? pctText((100 * n) / r.kills) : ''}
            </span>
          ))}
        </span>
        {/* the league's cumulative timing shares as ticks: where its 0-20s | 20-40s | 40s+ boundaries fall */}
        {r.lt?.slice(0, -1).map((_, i) => (
          <span key={i} className="tbar-tick" style={{ left: `${r.lt!.slice(0, i + 1).reduce<number>((x, y) => x + (y ?? 0), 0)}%` }} />
        ))}
      </span>
      <span>
        {pctText(aggPct(r))}
        {known < r.kills && <span className="dim small"> ({known} placed)</span>}
      </span>
      <span className={`style-tag ${st}`}>{st}</span>
    </div>
  )
}
