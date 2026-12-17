// Overview "top habits": 4 automatic reads computed from the team's aggregates. Each card says what the
// claim rests on (sample size) and links to the tab with the detail. Only claims the numbers support:
// thresholds below decide when we say "no clear lean" instead of making something up.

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

const MIN_MAPS = 3 // a map needs this many games to be called best/worst
const SIDE_LEAN_PTS = 5 // attack vs defense difference (points) before we call a lean
const MIN_SIDE_ROUNDS = 48 // ~4 maps of rounds on each side
const MIN_CASTS = 15 // utility habit needs this many casts

interface Card {
  kicker: string
  head: ReactNode
  evidence: ReactNode
  sample: string
  small?: boolean
  link: string
  linkLabel: string
  /** for "+ Playbook": the claim as plain text, the map it is about, and the data layer it can draw on a board */
  stat: string
  map?: string
  layer?: Layer | null
}

export function Habits({ team, stats }: { team: TeamFile; stats: StatsFile | null | undefined }) {
  const id = team.team.id
  const { sel, note, available } = usePatch()
  const patches = patchesParam(sel, available)
  const util = useUtilityHabit(id, sel)
  const cards: Card[] = [mapCard(team), sideCard(team)]
  const fc = stats ? firstContactCard(id, stats, patches) : null
  if (fc) cards.push(fc)
  if (util) cards.push(util)
  else if (stats) {
    const op = opCard(id, stats, patches)
    if (op) cards.push(op)
  }

  return (
    <section className="section">
      <div className="section-head">
        <h2>Top habits</h2>
        <span className="dim">
          Worked out automatically from the numbers below · each card shows its sample{note && <b className="patch-note"> · {note}</b>}
        </span>
      </div>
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
            <div className="habit-ev">{c.evidence}</div>
            <div className="habit-foot">
              <span className="dim small">
                {c.sample}
                {c.small && <SampleWarn>small sample</SampleWarn>}
              </span>
              <span className="habit-link">{c.linkLabel} →</span>
            </div>
          </a>
          </div>
        ))}
      </div>
    </section>
  )
}

function mapCard(team: TeamFile): Card {
  const id = team.team.id
  const ok = team.map_pool.filter((m) => m.played >= MIN_MAPS).sort((a, b) => (b.win_pct ?? 0) - (a.win_pct ?? 0) || b.played - a.played)
  if (ok.length === 0) {
    const most = team.map_pool[0]
    return {
      kicker: 'Map pool',
      head: 'No map played 3+ times yet',
      evidence: most ? `Most played: ${mapName(most.map)} (${most.played} maps, ${most.won}-${most.lost}).` : 'No maps.',
      sample: `${team.sample.maps} maps in total`,
      small: true,
      link: href(id, 'maps'),
      linkLabel: 'Maps',
      stat: most ? `No map played 3+ times; most played ${mapName(most.map)} (${most.won}-${most.lost})` : 'No maps',
      map: most?.map,
    }
  }
  const best = ok[0]
  const worst = ok.length > 1 ? ok[ok.length - 1] : null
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
    ) : (
      'Only one map has been played 3+ times.'
    ),
    sample: `${ok.length} maps played ${MIN_MAPS}+ times · ${best.played} games on ${mapName(best.map)}`,
    small: best.played < 5,
    link: href(id, 'maps', [best.map]),
    linkLabel: `${mapName(best.map)} page`,
    stat:
      `Best on ${mapName(best.map)}: ${best.won}-${best.lost} (${pctText(best.win_pct)})` +
      (worst ? `; weakest ${mapName(worst.map)}: ${worst.won}-${worst.lost} (${pctText(worst.win_pct)})` : ''),
    map: best.map,
  }
}

function sideCard(team: TeamFile): Card {
  const { attack, defense, pistols } = team.rounds
  const diff = (defense.pct ?? 0) - (attack.pct ?? 0)
  const enough = attack.played >= MIN_SIDE_ROUNDS && defense.played >= MIN_SIDE_ROUNDS
  const lean = enough && Math.abs(diff) >= SIDE_LEAN_PTS
  return {
    kicker: 'Attack vs defense',
    head: lean ? (
      <>
        {diff > 0 ? 'Defense' : 'Attack'}-sided: {pctText(diff > 0 ? defense.pct : attack.pct)} of {diff > 0 ? 'defense' : 'attack'} rounds won vs{' '}
        {pctText(diff > 0 ? attack.pct : defense.pct)}
      </>
    ) : (
      <>
        No clear side lean ({pctText(attack.pct)} attack, {pctText(defense.pct)} defense)
      </>
    ),
    evidence: (
      <>
        Pistol rounds: won {pistols.won} of {pistols.played} ({pctText(pistols.pct)}).{' '}
        {lean ? `A ${Math.round(Math.abs(diff))}-point gap.` : `Gap under ${SIDE_LEAN_PTS} points or too few rounds to call it.`}
      </>
    ),
    sample: `${attack.played} attack + ${defense.played} defense rounds`,
    small: !enough,
    link: href(team.team.id, 'maps'),
    linkLabel: 'Sides by map',
    stat: `${lean ? `${diff > 0 ? 'Defense' : 'Attack'}-sided` : 'No clear side lean'}: attack ${pctText(attack.pct)}, defense ${pctText(defense.pct)} of rounds won; pistols ${pistols.won} of ${pistols.played}`,
  }
}

function firstContactCard(id: string, stats: StatsFile, patches: string): Card | null {
  let fk = 0, contacts = 0, wfk = 0, wfd = 0
  for (const m of Object.values(stats.maps)) {
    const a = m.all
    if (!a) continue
    fk += a.fk
    contacts += a.contacts
    wfk += a.won_after_fk
    wfd += a.won_after_fd
  }
  if (!contacts) return null
  const fd = contacts - fk
  const pct = (100 * fk) / contacts
  const best = Object.entries(stats.maps)
    .filter(([, m]) => (m.all?.contacts ?? 0) >= 40)
    .sort((a, b) => (b[1].all!.fk_pct ?? 0) - (a[1].all!.fk_pct ?? 0))[0]
  return {
    kicker: 'First contact',
    head: (
      <>
        Win the first duel in {Math.round(pct)}% of rounds; round win {fk ? Math.round((100 * wfk) / fk) : 0}% when they do vs{' '}
        {fd ? Math.round((100 * wfd) / fd) : 0}% when they don't
      </>
    ),
    evidence: best ? (
      <>
        Best opening map: <b>{mapName(best[0])}</b>, first kill in {pctText(best[1].all!.fk_pct)} of {best[1].all!.contacts} rounds.
      </>
    ) : (
      'No map has 40+ rounds yet, so no per-map read.'
    ),
    sample: `${fk} first kills, ${fd} first deaths · ${contacts} rounds`,
    small: contacts < 100,
    link: href(id, 'maps', best ? [best[0]] : []),
    linkLabel: best ? `${mapName(best[0])} first contact` : 'Maps',
    stat:
      `Win the first duel in ${Math.round(pct)}% of rounds; round win ${fk ? Math.round((100 * wfk) / fk) : 0}% after it vs ${fd ? Math.round((100 * wfd) / fd) : 0}% without` +
      (best ? `; best opening map ${mapName(best[0])} (${pctText(best[1].all!.fk_pct)} of ${best[1].all!.contacts})` : ''),
    map: best?.[0],
    layer: best ? { kind: 'first_contact', team: id, map: best[0], side: 'all', which: 'fk', patches } : null,
  }
}

function opCard(id: string, stats: StatsFile, patches: string): Card | null {
  const op = stats.weapons?.operator
  const p = op && [...op.players].sort((a, b) => b.held_rounds - a.held_rounds)[0]
  if (!op || !p || p.held_rounds < 5) return null
  const topMap = Object.entries(op.maps).sort((a, b) => b[1].kills - a[1].kills)[0]?.[0]
  return {
    kicker: 'Operator',
    head: (
      <>
        {p.name} holds the Op in {pctText(p.held_pct)} of their rounds
      </>
    ),
    evidence: (
      <>
        {p.kills} Op kills, {p.first_bloods} of them first bloods. Team Op buy rate: {pctText(op.held_pct.defender)} on defense,{' '}
        {pctText(op.held_pct.attacker)} on attack.
      </>
    ),
    sample: `${p.held_rounds} Op rounds of ${p.rounds}`,
    small: p.held_rounds < 20,
    link: href(id, 'weapons'),
    linkLabel: 'Operator',
    stat: `${p.name} holds the Op in ${pctText(p.held_pct)} of their rounds; ${p.kills} Op kills, ${p.first_bloods} first bloods`,
    map: topMap,
    layer: topMap ? { kind: 'weapon', team: id, map: topMap, gun: 'operator', player: p.id, side: '', fb: false, pos: 'shooter', patches } : null,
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
      const rank = (a: string) => (AGENTS[a]?.role === 'Sentinel' ? 0 : 1)
      // with a patch filter, an agent's map count = its maps on those patches
      const maps = (e: (typeof entries)[number]) => (sel ? countIn(e.patches, sel) : e.maps)
      const pick = [...entries].filter((e) => maps(e) >= 2).sort((a, b) => rank(a.agent) - rank(b.agent) || maps(b) - maps(a))[0]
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
    sample: `${best.casts} casts · ${nMaps} maps on ${u.map.name}`,
    small: nMaps < 3,
    link: href(teamId, 'utility', [], { map, agent: u.agent, ability: best.ab }),
    linkLabel: 'Utility map',
    stat: `${agentName(u.agent)}${player ? ` (${player})` : ''} puts ${Math.round(best.regionPct)}% of ${abilityName(u.agent, best.ab)} on defense in the ${region} on ${u.map.name}; ${Math.round(best.setup)}% set up early`,
    map,
    layer: { kind: 'utility', team: teamId, map, file, agent: u.agent, ability: best.ab, side: best.side, round_type: 'all', games: keys ? [...keys] : null },
  }
}
