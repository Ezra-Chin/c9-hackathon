// Overview "Top habits": the team's key findings from the API (keyFindings.ts), the same three reads, in the same order,
// as the Scouting report's "Key findings". Each card says what the claim rests on and links to the tab with the detail.
// Without findings (API down, or a team too small to stand out from the league) it falls back to 4 automatic reads
// computed from the team's own aggregates, empty ones hidden.

import { useEffect, useState, type ReactNode } from 'react'
import {
  AGENTS,
  MAPS,
  abilityName,
  agentName,
  loadUtility,
  loadUtilityIndex,
  mapName,
  pctText,
  type StatsFile,
  type TeamFile,
  type UtilityFile,
} from '../../lib/data'
import { href } from '../../lib/state'
import { AgentIcon, SampleWarn } from '../../components/ui'
import { countIn, patchesParam, type PatchSel } from '../../lib/patch'
import { usePatch } from '../../lib/patchContext'
import { gamesOnPatches, scopedSummary } from '../utility/utilityScope'
import { AddToPlaybook } from '../playbook/AddToPlaybook'
import type { Layer } from '../playbook/types'
import { rankMaps } from './mapRank'
import { topAgent } from './topAgent'
import { evidence, WEAK_EVIDENCE, type Evidence } from './habitScore'
import type { Finding, InsightsFile } from '../../lib/insights'
import { num, ofText, plural } from '../../lib/text'
import { findingKicker, keyFindings, SURE } from './keyFindings'

const SIDE_LEAN_PTS = 5 // attack vs defense difference (points) before we call a lean
const MIN_SIDE_ROUNDS = 48 // ~4 maps of rounds on each side
const MIN_CASTS = 15 // utility habit needs this many casts

interface Card {
  kicker: string
  head: ReactNode
  evidence: ReactNode
  sample: string
  small?: boolean
  /** the small-sample tag's text (default "small sample") */
  warn?: string
  /** hover text for the sample line */
  tip?: string
  link: string
  linkLabel: string
  /** for "+ Playbook": the claim as plain text, the map it is about, and the data layer it can draw on a board */
  stat: string
  map?: string
  layer?: Layer | null
  ev: Evidence
}

type Baseline = InsightsFile['baseline'] | null | undefined

export function Habits({ team, stats, insights }: { team: TeamFile; stats: StatsFile | null | undefined; insights: InsightsFile | null | undefined }) {
  const id = team.team.id
  const { sel, note, available } = usePatch()
  const patches = patchesParam(sel, available)
  const util = useUtilityHabit(id, sel)
  const findings = keyFindings(insights)
  let cards: Card[] = findings.map((f) => findingCard(id, f, patches))
  if (insights !== undefined && !cards.length) {
    // fallback: the team's own reads, best-backed first, empty ones left out
    const fb = [mapCard(team), sideCard(team, insights?.baseline)]
    if (stats) fb.push(firstContactCard(id, stats, patches))
    if (util) fb.push(util)
    else if (stats) fb.push(opCard(id, stats, patches))
    cards = fb.filter((c): c is Card => c !== null)
    cards.sort((a, b) => Number(a.ev.weak) - Number(b.ev.weak) || b.ev.score - a.ev.score)
  }

  return (
    <section className="section">
      <div className="section-head">
        <h2>Top habits</h2>
        <span className="dim">
          {findings.length > 0 && 'Where they differ most from the league'}
          {note && <b className="patch-note"> · {note}</b>}
        </span>
      </div>
      {insights === undefined ? (
        <p className="dim">Loading habits…</p>
      ) : (
        <div className="habit-grid">
          {cards.map((c, i) => (
            <div key={i} className="habit-wrap">
              <AddToPlaybook
                className="habit-add"
                teamId={id}
                map={c.map}
                evidence={{ type: 'habit', title: `${c.kicker}: ${c.stat.split(';')[0]}`, stat: c.stat, sample: note ? `${c.sample} (${note})` : c.sample, route: c.link, layer: c.layer ?? null }}
              />
              <a className="card habit" href={c.link}>
                <div className="eyebrow">{c.kicker}</div>
                <div className="habit-head">{c.head}</div>
                {c.evidence && <div className="habit-ev">{c.evidence}</div>}
                <div className="habit-foot">
                  <span className="dim small" title={c.tip}>
                    {c.sample}
                    {c.small && <SampleWarn>{c.warn ?? 'small sample'}</SampleWarn>}
                  </span>
                  <span className="habit-link">{c.linkLabel} →</span>
                </div>
              </a>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

const LINK_LABEL: Record<Finding['link']['tab'], string> = { overview: 'Overview', matches: 'Matches', maps: 'Maps', utility: 'Utility map', weapons: 'Weapons' }

/** A card for one of the API's key findings. */
function findingCard(id: string, f: Finding, patches: string): Card {
  const kicker = findingKicker(f)
  const map = f.map ?? (f.link.tab === 'maps' ? f.link.path?.[0] : undefined)
  const linkLabel =
    f.link.tab === 'maps' && map ? `${mapName(map)} ${f.link.query?.view === 'spike' ? 'spike' : 'page'}` : f.kind.startsWith('gun') ? kicker : LINK_LABEL[f.link.tab]
  const side = f.link.query?.side
  return {
    kicker,
    head: f.agent ? (
      <span className="habit-agent">
        <AgentIcon agent={f.agent} size={24} />
        <span>{f.head}</span>
      </span>
    ) : (
      f.head
    ),
    evidence: f.evidence,
    // how sure, in the same plain words on every finding card (and on the report): Clear / Likely pattern, Small sample.
    // The tier is the gap's p-value at this many rounds, not the rounds alone: 51 rounds can be a small sample for a
    // 17-point gap while 35 rounds is enough for a 20-point one, so the hover says which.
    sample: SURE[f.stat.conf ?? 'low'],
    tip: f.stat.conf === 'high' || f.stat.conf === 'medium' ? undefined : `${num(f.stat.n)} is too few to be sure of a ${Math.round(Math.abs(f.stat.diff))}-point gap from the league`,
    link: href(id, f.link.tab, f.link.path ?? [], f.link.query ?? {}),
    linkLabel,
    stat: `${f.head}; ${f.evidence}`,
    map,
    layer:
      f.kind === 'first_contact' && map && (side === 'attacker' || side === 'defender')
        ? { kind: 'first_contact', team: id, map, side, which: 'fk', patches }
        : null,
    ev: { score: f.strength, weak: f.stat.conf === 'low' },
  }
}

function mapCard(team: TeamFile): Card | null {
  const id = team.team.id
  // the one best / weakest rule (mapRank.ts): maps played 3+ times, highest / lowest win %
  const { best, worst } = rankMaps(team.map_pool)
  if (!best) return null // fewer than 2 maps played 3+ times: nothing to say yet, so no card
  return {
    kicker: 'Map pool',
    head: (
      <>
        Best on <b>{mapName(best.map)}</b>: {best.won}-{best.lost} ({pctText(best.win_pct)})
      </>
    ),
    evidence: worst ? (
      <>
        Weakest: <b>{mapName(worst.map)}</b> {worst.won}-{worst.lost} ({pctText(worst.win_pct)}). Attack rounds on {mapName(best.map)}:{' '}
        {pctText(best.attack.pct)}, defense {pctText(best.defense.pct)}.
      </>
    ) : null,
    sample: `${plural(best.played, 'map')} on ${mapName(best.map)}`,
    small: best.played < 5,
    link: href(id, 'maps', [best.map]),
    linkLabel: `${mapName(best.map)} page`,
    stat:
      `Best on ${mapName(best.map)}: ${best.won}-${best.lost} (${pctText(best.win_pct)})` +
      (worst ? `; weakest ${mapName(worst.map)}: ${worst.won}-${worst.lost} (${pctText(worst.win_pct)})` : ''),
    map: best.map,
    // a single map's record is rarely strong evidence (10-4 is p ~ 0.1 against a coin flip)
    ev: evidence(best.won, best.played, 0.5, 5),
  }
}

function sideCard(team: TeamFile, baseline: Baseline): Card | null {
  const { attack, defense } = team.rounds
  // too few rounds on a side to call a lean: that's not a habit, so no card
  if (attack.played < MIN_SIDE_ROUNDS || defense.played < MIN_SIDE_ROUNDS) return null
  const lgA = baseline?.sides.attacker
  const lgD = baseline?.sides.defender
  // evidence: the side that is further from the league's own rate for that side
  const evs = [
    lgA != null ? evidence(attack.won, attack.played, lgA / 100, MIN_SIDE_ROUNDS) : WEAK_EVIDENCE,
    lgD != null ? evidence(defense.won, defense.played, lgD / 100, MIN_SIDE_ROUNDS) : WEAK_EVIDENCE,
  ].sort((a, b) => b.score - a.score)
  const diff = (defense.pct ?? 0) - (attack.pct ?? 0)
  const lean = Math.abs(diff) >= SIDE_LEAN_PTS
  const better = diff > 0 ? 'Defense' : 'Attack'
  const both = `${pctText(attack.pct)} attack, ${pctText(defense.pct)} defense`
  // two honest reads: a named lean, or genuinely even
  const read = lean ? `${better}-sided` : 'Even on both sides'
  return {
    kicker: 'Attack vs defense',
    head: lean ? (
      <>
        {better}-sided: {pctText(diff > 0 ? defense.pct : attack.pct)} of {better.toLowerCase()} rounds won vs{' '}
        {pctText(diff > 0 ? attack.pct : defense.pct)} on {diff > 0 ? 'attack' : 'defense'}
      </>
    ) : (
      <>
        {read} ({both})
      </>
    ),
    evidence: (
      <>
        {lgA != null && lgD != null && (
          <>
            League: {pctText(lgA)} attack, {pctText(lgD)} defense.{' '}
          </>
        )}
        {lean && `A ${Math.round(Math.abs(diff))}-point gap.`}
      </>
    ),
    sample: `${num(attack.played)} attack + ${plural(defense.played, 'defense round')}`,
    link: href(team.team.id, 'maps'),
    linkLabel: 'Sides by map',
    stat: `${read}: attack ${pctText(attack.pct)}, defense ${pctText(defense.pct)} of rounds won`,
    ev: evs[0],
  }
}

function firstContactCard(id: string, stats: StatsFile, patches: string): Card | null {
  let fk = 0, contacts = 0
  for (const m of Object.values(stats.maps)) {
    const a = m.all
    if (!a) continue
    fk += a.fk
    contacts += a.contacts
  }
  if (!contacts) return null
  const pct = Math.round((100 * fk) / contacts)
  const best = Object.entries(stats.maps)
    .filter(([, m]) => (m.all?.contacts ?? 0) >= 40)
    .sort((a, b) => (b[1].all!.fk_pct ?? 0) - (a[1].all!.fk_pct ?? 0))[0]
  // one percentage (the head); everything else is a count
  return {
    kicker: 'First contact',
    head: <>Won {pct}% of first duels</>,
    evidence: best ? (
      <>
        Best on <b>{mapName(best[0])}</b>: won {ofText(best[1].all!.fk, best[1].all!.contacts)}.
      </>
    ) : null,
    sample: ofText(fk, contacts, 'first duel'),
    small: contacts < 100,
    link: href(id, 'maps', best ? [best[0]] : []),
    linkLabel: best ? `${mapName(best[0])} first contact` : 'Maps',
    stat: `Won ${pct}% of first duels (${ofText(fk, contacts)})` + (best ? `; best on ${mapName(best[0])} (${ofText(best[1].all!.fk, best[1].all!.contacts)})` : ''),
    map: best?.[0],
    layer: best ? { kind: 'first_contact', team: id, map: best[0], side: 'all', which: 'fk', patches } : null,
    ev: evidence(fk, contacts, 0.5, 100),
  }
}

function opCard(id: string, stats: StatsFile, patches: string): Card | null {
  const op = stats.weapons?.operator
  const p = op && [...op.players].sort((a, b) => b.held_rounds - a.held_rounds)[0]
  if (!op || !p || p.held_rounds < 5) return null
  const topMap = Object.entries(op.maps).sort((a, b) => b[1].kills - a[1].kills)[0]?.[0]
  // named by their most-played agent (the naming rule), not the agent they had the Op on
  const agent = topAgent(stats.players.find((s) => s.id === p.id)?.agents ?? [])
  const who = agent ? `${agentName(agent)} (${p.name})` : p.name
  return {
    kicker: 'Operator',
    head: agent ? (
      <span className="habit-agent">
        <AgentIcon agent={agent} size={24} />
        <span>
          {agentName(agent)}
          <span className="who-player"> ({p.name})</span> holds the Op in {pctText(p.held_pct)} of their rounds
        </span>
      </span>
    ) : (
      <>
        {p.name} holds the Op in {pctText(p.held_pct)} of their rounds
      </>
    ),
    evidence: (
      <>
        Team: Op held in {pctText(op.held_pct.defender)} of defense rounds, {pctText(op.held_pct.attacker)} of attack rounds.
      </>
    ),
    sample: `Op in ${ofText(p.held_rounds, p.rounds, 'round')} · ${plural(p.kills, 'kill')}`,
    small: p.held_rounds < 20,
    link: href(id, 'weapons'),
    linkLabel: 'Operator',
    stat: `${who} holds the Op in ${pctText(p.held_pct)} of their rounds; ${p.kills} Op kills, ${p.first_bloods} first kills`,
    map: topMap,
    layer: topMap ? { kind: 'weapon', team: id, map: topMap, gun: 'operator', player: p.id, side: '', fb: false, pos: 'shooter', patches } : null,
    // no league baseline on this card ): middling score, weak on a small sample
    ev: { score: 2, weak: p.held_rounds < 20 },
  }
}

/** Utility habit: the team's most-played sentinel (else controller); its most "set up" ability + side. */
function useUtilityHabit(teamId: string, sel: PatchSel): Card | null {
  const selKey = sel ? [...sel].join(',') : ''
  // the card remembers which team + patch selection it was worked out for, so a stale one is never shown
  const [card, setCard] = useState<{ key: string; card: Card | null }>({ key: '', card: null })
  useEffect(() => {
    let live = true
    loadUtilityIndex(teamId).then(async (entries) => {
      // sentinel first, else controller (the Utility tab also lists initiators and duelists: not used here)
      const rank = (a: string) => ({ Sentinel: 0, Controller: 1 } as Record<string, number>)[AGENTS[a]?.role ?? ''] ?? 9
      // with a patch filter, an agent's map count = its maps on those patches
      const maps = (e: (typeof entries)[number]) => (sel ? countIn(e.patches, sel) : e.maps)
      const pick = [...entries].filter((e) => maps(e) >= 2 && rank(e.agent) < 9).sort((a, b) => rank(a.agent) - rank(b.agent) || maps(b) - maps(a))[0]
      if (!pick) return
      const u = await loadUtility(teamId, pick.file)
      if (!u || !live) return
      setCard({ key: `${teamId}|${selKey}`, card: utilityCard(teamId, u, sel, pick.file) })
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, selKey])
  return card.key === `${teamId}|${selKey}` ? card.card : null
}

function utilityCard(teamId: string, u: UtilityFile, sel: PatchSel, file: string): Card | null {
  // patch filter: add up the per-game cells of the games on the selected patches (as the Utility tab does)
  const keys = sel ? new Set(gamesOnPatches(u, sel).map((g) => g.key)) : null
  const nMaps = keys ? keys.size : u.sample.maps
  let best: { ab: string; side: 'attacker' | 'defender'; setup: number; casts: number; region: string; regionPct: number } | null = null
  for (const [ab, sides] of Object.entries(u.abilities)) {
    // defense setups are the readable habit; attack utility is often just used in spawn while walking out
    for (const side of ['defender'] as const) {
      const s = keys ? scopedSummary(u, keys, ab, side, 'all', MAPS[u.map.name.toLowerCase()]) : sides[side]
      const top = s?.regions.find((r) => !/side|spawn/i.test(r.region))
      if (!s || s.casts < MIN_CASTS || !top || s.setup_pct < 60) continue // only real setups
      const score = top.pct // the most concentrated habit = most predictable
      if (!best || score > best.regionPct) best = { ab, side, setup: s.setup_pct, casts: s.casts, region: top.region, regionPct: score }
    }
  }
  if (!best) return null
  const player = u.players[0]?.name
  const map = u.map.name.toLowerCase()
  const region = ['A', 'B', 'C'].includes(best.region) ? `${best.region} site area` : best.region
  return {
    kicker: 'Utility setup',
    head: (
      <span className="habit-agent">
        <AgentIcon agent={u.agent} size={24} />
        <span>
          {agentName(u.agent)}
          {player && <span className="who-player"> ({player})</span>} puts {Math.round(best.regionPct)}% of {abilityName(u.agent, best.ab)} on{' '}
          {best.side === 'defender' ? 'defense' : 'attack'} in the {region}
        </span>
      </span>
    ),
    evidence: (
      <>
        On {u.map.name}. {Math.round(best.setup)}% of their defense {abilityName(u.agent, best.ab)} casts are set up in the buy phase or the first 15 s.
      </>
    ),
    sample: `${plural(best.casts, 'cast')} · ${plural(nMaps, 'map')} on ${u.map.name}`,
    small: nMaps < 3,
    link: href(teamId, 'utility', [], { map, agent: u.agent, ability: best.ab }),
    linkLabel: 'Utility map',
    stat: `${agentName(u.agent)}${player ? ` (${player})` : ''} puts ${Math.round(best.regionPct)}% of ${abilityName(u.agent, best.ab)} on defense in the ${region} on ${u.map.name}; ${Math.round(best.setup)}% set up early`,
    map,
    layer: { kind: 'utility', team: teamId, map, file, agent: u.agent, ability: best.ab, side: best.side, round_type: 'all', games: keys ? [...keys] : null },
    // no league baseline on this card ): a concentrated setup on 3+ maps is a habit
    ev: { score: 3, weak: nMaps < 3 || best.casts < 2 * MIN_CASTS },
  }
}
