// Maps tab: the map pool, and one page per map (record, sides, pistols, comps, results on that map,
// and FIRST CONTACT: where this team's first kills and first deaths happen, from aggregated bins).

import type { ReactNode } from 'react'
import { Heatmap } from '../../components/Heatmap'
import { MAPS, mapName, pctText, shortDate, type FirstContactSide, type StatsFile, type TeamFile, type Zone } from '../../lib/data'
import { MapCard } from '../../components/MapCard'
import { compText } from '../../lib/comps'
import { href, navigate } from '../../lib/state'
import { AgentIcon, Empty, Facts, Minimap, SampleWarn, Stat } from '../../components/ui'
import { patchLabel, patchesParam } from '../../lib/patch'
import { ROUND_TYPE_LABEL, roundFilterOf, type RoundTypeFilter } from '../../lib/economy'
import { firstContactByType, firstContactCounts } from '../../lib/patchViews'
import { RoundTypeSeg } from '../../components/RoundTypeSeg'
import { usePatch } from '../../lib/patchContext'
import { AddToPlaybook } from '../playbook/AddToPlaybook'
import { SpikePanel } from './SpikePanel'
import './spike.css'
import { eventParts, num, ofText, plural } from '../../lib/text'

const SMALL_MAPS = 3
const SMALL_CONTACTS = 30
const TOP_ZONES = 5 // the zone list stays as tall as the two heatmaps next to it

export function MapsTab({ team, stats, map, query }: { team: TeamFile; stats: StatsFile | null | undefined; map?: string; query: Record<string, string> }) {
  const { note } = usePatch()
  if (!map) {
    return (
      <section className="section">
        <div className="section-head">
          <h2>Map pool</h2>
          <span className="dim">
            {note && <b className="patch-note">{note}: </b>}
            {plural(team.map_pool.length, 'map')}
          </span>
        </div>
        <div className="pool-grid">
          {team.map_pool.map((m) => (
            <a key={m.map} href={href(team.team.id, 'maps', [m.map])} className="card-link">
              <MapCard m={m} />
            </a>
          ))}
        </div>
      </section>
    )
  }
  // first contact defaults to both sides, so its % matches the "First contact" card in the header
  const side: Side = query.side === 'attacker' || query.side === 'defender' ? query.side : 'all'
  return <MapPage team={team} stats={stats} map={map} side={side} query={query} />
}

type Side = 'all' | 'attacker' | 'defender'

function MapPage({ team, stats, map, side, query }: { team: TeamFile; stats: StatsFile | null | undefined; map: string; side: Side; query: Record<string, string> }) {
  const id = team.team.id
  const { note, sel } = usePatch()
  const m = team.map_pool.find((x) => x.map === map)
  if (!m) return <Empty title={`${team.team.name} hasn't played ${mapName(map)} ${note ? `on ${note.replace(/ only$/, '')}` : 'in this data'}`} />
  const results = team.history.flatMap((s) => s.maps.filter((x) => x.map === map).map((x) => ({ s, x })))
  const fcAll = stats?.maps[map]
  // first contact's own round type filter (?fcrt=; the spike panel below has its own ?rt=)
  const fcRt = roundFilterOf(query.fcrt)
  const fc: FirstContactSide | undefined = (stats ? firstContactByType(stats, sel, fcRt, map) : undefined)?.[side]
  const fcCount = stats ? firstContactCounts(stats, sel, map, side) : undefined
  const small = m.played < SMALL_MAPS
  const setSide = (s: Side) => navigate(href(id, 'maps', [map], { ...query, view: undefined, side: s === 'all' ? undefined : s }), true)
  const setFcRt = (v: RoundTypeFilter) => navigate(href(id, 'maps', [map], { ...query, view: undefined, fcrt: v === 'all' ? undefined : v }), true)

  return (
    <>
      <div className="map-hero" style={MAPS[map] ? { backgroundImage: `url(${MAPS[map].splash})` } : undefined}>
        <div>
          <div className="eyebrow">Map report · {team.team.name}</div>
          <h1>{mapName(map)}</h1>
          <p className="lede">
            {note && <b className="patch-note">{note}: </b>}
            {plural(m.played, 'map')}, {plural(m.rounds_played, 'round')} · last played {shortDate(m.last_played)}
            {small && <SampleWarn>small sample</SampleWarn>}
          </p>
        </div>
        <div className="map-hero-actions">
          <AddToPlaybook
            teamId={id}
            map={map}
            evidence={{
              type: 'map',
              title: `${team.team.name} on ${mapName(map)}: ${m.won}-${m.lost}`,
              stat: `${m.won}-${m.lost} (${pctText(m.win_pct)}); attack ${pctText(m.attack.pct)}, defense ${pctText(m.defense.pct)} of rounds won${m.pistols ? `; pistols ${ofText(m.pistols.won, m.pistols.played)} won` : ''}`,
              sample: `${note ? `${note}: ` : ''}${plural(m.played, 'map')}, ${plural(m.rounds_played, 'round')}`,
              route: href(id, 'maps', [map]),
              layer: null,
            }}
          />
          <a className="primary" href={href(id, 'utility', [], { map })}>
            Utility on {mapName(map)} →
          </a>
        </div>
      </div>

      <section className="stats">
        <Stat k="Record" v={`${m.won}-${m.lost}`} sub={`${pctText(m.win_pct)} map win rate`} tone={(m.win_pct ?? 0) >= 50 ? 'accent' : 'warm'} />
        <Stat k="Attack rounds" v={pctText(m.attack.pct)} sub={`${ofText(m.attack.won, m.attack.played)} won`} />
        <Stat k="Defense rounds" v={pctText(m.defense.pct)} sub={`${ofText(m.defense.won, m.defense.played)} won`} />
        <Stat k="Pistols" v={pctText(m.pistols?.pct)} sub={m.pistols ? `${ofText(m.pistols.won, m.pistols.played)} won` : 'no pistol rounds'} />
        <Stat
          k="First contact"
          v={pctText(fcAll?.all?.fk_pct)}
          sub={fcAll?.all ? `first kill in ${ofText(fcAll.all.fk, fcAll.all.contacts, 'round')}` : 'no data'}
        />
      </section>

      <section className="section">
        <div className="section-head">
          <h2>First contact on {mapName(map)}</h2>
          <div className="fc-filters">
            {stats?.by_patch && (
              <div className="fc-filter">
                <span className="filter-label">ROUND</span>
                <RoundTypeSeg value={fcRt} onChange={setFcRt} count={fcCount} bonus />
              </div>
            )}
            <div className="fc-filter">
              <span className="filter-label">SIDE</span>
              <div className="seg">
                {(['all', 'attacker', 'defender'] as Side[]).map((s) => (
                  <button key={s} className={side === s ? 'on' : ''} aria-pressed={side === s} onClick={() => setSide(s)}>
                    {s === 'all' ? 'Both sides' : s === 'attacker' ? 'Attack' : 'Defense'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        {!fc ? (
          <Empty title="No first contact data">
            {stats === null ? "The local API didn't send this team's stats." : `No ${fcRt === 'all' ? '' : ROUND_TYPE_LABEL[fcRt].toLowerCase() + ' '}${side === 'all' ? '' : side + ' '}rounds on this map.`}
          </Empty>
        ) : (
          <FirstContact fc={fc} map={map} teamId={id} teamName={team.team.name} side={side} rt={fcRt} />
        )}
      </section>

      <SpikePanel teamId={id} map={map} query={query} />

      <section className="map-lists">
        <div className="card list-card">
          <h2>Comps</h2>
          <div className="map-comps">
          {m.comps.map((c, i) => (
            <div key={i} className="roster-row">
              <span className="agent-row">
                {c.agents.map((a, j) => (
                  <AgentIcon key={j} agent={a} size={30} />
                ))}
              </span>
              <span className="dim small">{compText(c, m.played)}</span>
            </div>
          ))}
          </div>
        </div>
        <div className="card list-card map-results">
          <h2>Results on {mapName(map)}</h2>
          {results.map(({ s, x }) => (
            <a key={`${s.series_id}-${x.game}`} className="result-row link-row" href={href(id, 'matches', [s.series_id, x.game ?? 1])}>
              <span className={x.won ? 'wl win' : 'wl loss'}>{x.won ? 'W' : 'L'}</span>
              <div>
                <div className="name">
                  vs {s.opponent.name} <span className="score">{x.score}–{x.opp_score}</span>
                </div>
                <div className="dim small">
                  <Facts
                    items={[
                      shortDate(s.date),
                      `patch ${patchLabel(x.patch)}`,
                      ...eventParts(s.event),
                      x.first_side && `started on ${x.first_side === 'attacker' ? 'attack' : 'defense'}`,
                    ]}
                  />
                </div>
              </div>
            </a>
          ))}
        </div>
      </section>
    </>
  )
}

function FirstContact({ fc, map, teamId, teamName, side, rt }: { fc: FirstContactSide; map: string; teamId: string; teamName: string; side: Side; rt: RoundTypeFilter }) {
  const small = fc.contacts < SMALL_CONTACTS
  const { note, sel, available } = usePatch()
  const sideText = (side === 'all' ? '' : side === 'attacker' ? ' on attack' : ' on defense') + (rt === 'all' ? '' : `, ${ROUND_TYPE_LABEL[rt].toLowerCase()} rounds`)
  // "+ Playbook" on each heatmap: the zones as evidence, the heatmap as a data layer on the board
  const evidence = (which: 'fk' | 'fd') => {
    const zones = (which === 'fk' ? fc.fk_zones : fc.fd_zones) ?? []
    const n = which === 'fk' ? fc.fk : fc.fd
    return {
      type: 'first_contact' as const,
      title: `Where ${teamName} ${which === 'fk' ? 'get the first kill' : 'lose the first duel'} on ${mapName(map)}${sideText}`,
      stat:
        (which === 'fk' ? `First kill in ${pctText(fc.fk_pct)} of rounds` : `First death in ${ofText(fc.fd, fc.contacts, 'round')}`) +
        (zones[0] ? `; top zone ${zones[0].zone} (${ofText(zones[0].count, n)})` : '') +
        (zones[1] ? `, then ${zones[1].zone} (${zones[1].count})` : ''),
      sample: `${note ? `${note}: ` : ''}${plural(fc.contacts, 'round')} with a first kill · ${plural(n, which === 'fk' ? 'first kill' : 'first death')}`,
      route: href(teamId, 'maps', [map], { side: side === 'all' ? undefined : side, fcrt: rt === 'all' ? undefined : rt }),
      layer: { kind: 'first_contact' as const, team: teamId, map, side, which, patches: patchesParam(sel, available), round_type: rt },
    }
  }
  return (
    <>
      <section className="stats four">
        <Stat k="First kills won" v={pctText(fc.fk_pct)} sub={
            <>
              {plural(fc.fk, 'first kill')}, {plural(fc.fd, 'first death')} in {plural(fc.contacts, 'round')}
              {small && <SampleWarn>few rounds</SampleWarn>}
            </>
          } tone="accent" />
        <Stat k="Win after first kill" v={pctText(fc.won_after_fk_pct)} sub={`${ofText(fc.won_after_fk, fc.fk, 'round')}`} />
        <Stat k="Win after first death" v={pctText(fc.won_after_fd_pct)} sub={`${ofText(fc.won_after_fd, fc.fd, 'round')}`} />
        <Stat k="Typical time" v={fc.median_time == null ? '–' : `${Math.round(fc.median_time)} s`} sub="median after barriers drop" />
      </section>
      <div className="fc-grid">
        <FcMap title="Where they get the first kill" sub={plural(fc.fk, 'first kill')} map={map} bins={fc.fk_heatmap} zones={fc.fk_zones ?? []} add={<AddToPlaybook teamId={teamId} map={map} evidence={evidence('fk')} />} />
        <FcMap title="Where they lose the first duel" sub={plural(fc.fd, 'first death')} map={map} bins={fc.fd_heatmap} zones={fc.fd_zones ?? []} add={<AddToPlaybook teamId={teamId} map={map} evidence={evidence('fd')} />} />
        <div className="card spots">
          <h3>First contact zones</h3>
          <div className="spot-cols">
            <span>Zone</span>
            <span>Share</span>
          </div>
          {fc.zones.slice(0, TOP_ZONES).map((z, i) => (
            <div key={z.zone} className="spot-row">
              <div className="rank">{String(i + 1).padStart(2, '0')}</div>
              <div>
                <div className="name">{z.zone}</div>
                <div className="toward">
                  {ofText(z.won, z.count, 'first contact')} won
                </div>
                <div className="bar">
                  <span style={{ width: `${z.won_pct ?? 0}%` }} />
                </div>
              </div>
              <div className="pct">{pctText(z.pct)}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

function FcMap({ title, sub, map, bins, zones, add }: { title: string; sub: string; map: string; bins: { bins: number; cells: [number, number, number][] }; zones: Zone[]; add?: ReactNode }) {
  const top = zones.slice(0, 4)
  return (
    <div className="card map-card">
      <div className="map-head">
        <h2>{title}</h2>
        {add}
      </div>
      <Minimap map={map} callouts={false}>
        <Heatmap bins={bins.bins} cells={bins.cells} />
        {top.map((z, i) => (
          <div key={z.zone} className="spot-num" style={{ left: `${z.x * 100}%`, top: `${z.y * 100}%` }}>
            {i + 1}
          </div>
        ))}
      </Minimap>
      <div className="fc-legend">
        {top.map((z, i) => (
          <span key={z.zone}>
            <b>{i + 1}</b> {z.zone} <span className="dim">{num(z.count)} ({pctText(z.pct)})</span>
          </span>
        ))}
      </div>
      <div className="map-legend">
        <span>{sub}</span>
      </div>
    </div>
  )
}
