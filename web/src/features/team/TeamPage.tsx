// Full team page: top nav (Overview | Matches | Maps | Players | Utility | Weapons | Playbook),
// breadcrumbs, then whatever the URL points at. Every view is a URL (see state.ts), so back/reload work.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { agentName, loadStats, loadTeam, mapName, monthRange, pctText, shortDate, teamById, type SideStat, type StatsFile, type TeamFile } from '../../lib/data'
import { Overview } from './Overview'
import { Habits } from './Habits'
import { useInsights } from './useInsights'
import { MIN_MAPS, rankMaps, sweepText } from './mapRank'
import { leagueText } from './leagueText'
import { eventParts, ofText, plural } from '../../lib/text'
import './team.css'
import '../../components/keyboard.css'
import { MatchesTab } from '../matches/MatchesTab'
import { MapsTab } from '../maps/MapsTab'
import { PlayersTab } from '../players/PlayersTab'
import { playerLabel } from '../players/playerLabel'
import { WeaponsTab } from '../weapons/WeaponsTab'
import { TABS, href, type Route } from '../../lib/state'
import { UtilityTab } from '../utility/UtilityTab'
import { PlaybookTab } from '../playbook/PlaybookTab'
import { ScoutingReport } from '../scouting/ScoutingReport'
import { Breadcrumbs, Empty, Stat } from '../../components/ui'
import { LoadError } from '../../components/LoadError'
import { PatchPicker } from '../../components/PatchPicker'
import { parsePatches, selectionLabel } from '../../lib/patch'
import { PatchCtx, usePatch, type PatchFilter } from '../../lib/patchContext'
import { statsView, teamView } from '../../lib/patchViews'

export function TeamPage({ teamId, route }: { teamId: string; route: Route }) {
  const summary = teamById(teamId)
  const [team, setTeam] = useState<TeamFile | null | undefined>(undefined)
  const [stats, setStats] = useState<StatsFile | null | undefined>(undefined)
  // bumped by "Try again" (and by opening another page after a failed load): asks the API again
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => {
    setTeam((t) => t ?? undefined)
    setStats((s) => s ?? undefined)
    setAttempt((n) => n + 1)
  }, [])
  // App gives this component key={teamId}, so state starts fresh (undefined = loading) per team
  useEffect(() => {
    let live = true
    loadTeam(teamId).then((t) => live && setTeam(t))
    loadStats(teamId).then((s) => live && setStats(s))
    return () => {
      live = false
    }
  }, [teamId, attempt])
  // a failed load retries by itself when the coach moves to another tab or sub-page (state adjusted during render)
  const where = `${route.tab}/${route.path.join('/')}`
  const [seenWhere, setSeenWhere] = useState(where)
  if (seenWhere !== where) {
    setSeenWhere(where)
    if (team === null || stats === null) retry()
  }

  if (!summary) return <p className="lede">That team isn't in the data.</p>
  if (team === undefined) return <p className="lede">Loading {summary.name}…</p>
  if (team === null) return <LoadError title={`Couldn't load ${summary.name}`} onRetry={retry} />
  return <TeamBody teamId={teamId} fullTeam={team} fullStats={stats} route={route} onRetry={retry} />
}

/** The page once the team file is loaded: applies the patch filter (?patches=) to every tab. */
function TeamBody({
  teamId,
  fullTeam,
  fullStats,
  route,
  onRetry,
}: {
  teamId: string
  fullTeam: TeamFile
  fullStats: StatsFile | null | undefined
  route: Route
  onRetry: () => void
}) {
  const available = useMemo(() => fullTeam.patches ?? [], [fullTeam])
  const raw = route.query.patches
  const filter = useMemo<PatchFilter>(() => {
    const sel = parsePatches(raw, available)
    const label = selectionLabel(sel, available)
    return { sel, available, label, note: !sel ? '' : sel.size ? `${label} only` : 'No patches picked' }
  }, [raw, available])
  const team = useMemo(() => teamView(fullTeam, filter.sel), [fullTeam, filter])
  const stats = useMemo(() => (fullStats ? statsView(fullStats, filter.sel) : fullStats), [fullStats, filter])

  const { tab, path, query } = route
  const crumbs: { label: ReactNode; href?: string }[] = [{ label: team.team.name, href: href(teamId) }]
  const tabInfo = TABS.find((t) => t.id === tab)
  if (tab === 'scouting') crumbs.push({ label: 'Scouting report' })
  else if (tabInfo && tab !== 'overview') crumbs.push({ label: tabInfo.label, href: href(teamId, tab) })
  if (tab === 'matches' && path[0]) {
    const s = fullTeam.history.find((x) => x.series_id === path[0])
    crumbs.push({ label: s ? `vs ${s.opponent.name} · ${shortDate(s.date)}` : `Match ${path[0]}`, href: href(teamId, 'matches', [path[0]]) })
    const g = s?.maps.find((m) => String(m.game) === path[1])
    if (path[1]) crumbs.push({ label: g ? `Map ${g.game}: ${mapName(g.map)}` : `Map ${path[1]}`, href: href(teamId, 'matches', [path[0], path[1]]) })
    if (path[2] === 'utility') crumbs.push({ label: 'Utility' })
    else if (query.r && query.r !== 'all') crumbs.push({ label: `Round ${query.r}` })
    else if (query.r === 'all') crumbs.push({ label: 'All rounds' })
  }
  if (tab === 'maps' && path[0]) crumbs.push({ label: mapName(path[0]) })
  if (tab === 'players' && path[0]) {
    const p = stats?.players.find((x) => x.id === path[0])
    crumbs.push({ label: p ? playerLabel(p) : 'Player' })
  }
  if (tab === 'playbook' && path[0] === 'print') crumbs.push({ label: 'Print' })
  if (tab === 'utility' && (query.map || query.agent)) crumbs.push({ label: [query.map && mapName(query.map), query.agent && agentName(query.agent)].filter(Boolean).join(' · ') })

  const empty = filter.sel !== null && team.sample.maps === 0
  return (
    <PatchCtx.Provider value={filter}>
      <div className="team-top">
        <div className="team-title">
          <span className="team-title-name">{team.team.name}</span>
          <PatchPicker available={available} sel={filter.sel} label={filter.label} />
          {/* the Overview and the report open with the team's own header: their meta is said there, once */}
          {tab !== 'overview' && tab !== 'scouting' && (
            <span className="dim small">
              {team.team.league} · {filter.note && <b className="patch-note">{filter.note}: </b>}
              {plural(team.sample.maps, 'map')} · {team.record.won}-{team.record.lost}
            </span>
          )}
          <a
            className={tab === 'scouting' ? 'primary ghost team-report-link on' : 'primary ghost team-report-link'}
            href={href(teamId, 'scouting')}
            aria-current={tab === 'scouting' ? 'page' : undefined}
            aria-label="Scouting report"
          >
            {/* phones show "Report" so the button fits on the team-name line (scouting.css) */}
            <span className="report-long">Scouting report</span>
            <span className="report-short">Report</span>
          </a>
        </div>
        <TopNav teamId={teamId} tab={tab} />
      </div>
      {crumbs.length > 1 ? <Breadcrumbs items={crumbs} /> : <div className="crumbs-gap" />}
      {fullStats === null && <LoadError inline title="Couldn't load player and map stats" onRetry={onRetry} />}

      {empty ? (
        <Empty title="No patches selected">Tick at least one patch in the Patches menu next to the team name, or pick All patches.</Empty>
      ) : (
        <TabBody teamId={teamId} team={team} fullTeam={fullTeam} stats={stats} route={route} />
      )}
    </PatchCtx.Provider>
  )
}

/** The tab bar. When it scrolls sideways (tablet / phone) the clipped edge fades out (data-more="l r", index.css)
 *  and the open tab is scrolled into view, so the tabs past the edge don't look like they don't exist. */
function TopNav({ teamId, tab }: { teamId: string; tab: Route['tab'] }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = ref.current
    if (!nav) return
    const mark = () => {
      const max = nav.scrollWidth - nav.clientWidth
      nav.dataset.more = [nav.scrollLeft > 2 && 'l', nav.scrollLeft < max - 2 && 'r'].filter(Boolean).join(' ')
    }
    mark()
    nav.addEventListener('scroll', mark, { passive: true })
    window.addEventListener('resize', mark)
    return () => {
      nav.removeEventListener('scroll', mark)
      window.removeEventListener('resize', mark)
    }
  }, [])
  useEffect(() => {
    const nav = ref.current
    const on = nav?.querySelector('a.on')
    if (!nav || !on || nav.scrollWidth <= nav.clientWidth) return
    const n = nav.getBoundingClientRect()
    const a = on.getBoundingClientRect()
    if (a.left < n.left + 32 || a.right > n.right - 32) nav.scrollLeft += a.left - n.left - (n.width - a.width) / 2
  }, [tab])
  return (
    <nav className="topnav" ref={ref}>
      {TABS.map((t) => (
        <a key={t.id} href={href(teamId, t.id)} className={t.id === tab ? 'on' : ''}>
          {t.label}
          {t.soon && <span className="soon">soon</span>}
        </a>
      ))}
    </nav>
  )
}

function TabBody({ teamId, team, fullTeam, stats, route }: { teamId: string; team: TeamFile; fullTeam: TeamFile; stats: StatsFile | null | undefined; route: Route }) {
  const { tab, path, query } = route
  const { sel } = usePatch()
  return (
    <>
      {tab === 'overview' && <OverviewPage team={team} stats={stats} />}
      {tab === 'matches' && <MatchesTab team={team} fullTeam={fullTeam} path={path} query={query} />}
      {tab === 'maps' && <MapsTab team={team} stats={stats} map={path[0]} query={query} />}
      {tab === 'players' && <PlayersTab team={team} stats={stats} playerId={path[0]} />}
      {tab === 'utility' && (
        <UtilityTab
          key={`${teamId}/${sel ? [...sel].join(',') : 'all'}`}
          teamId={teamId}
          teamName={team.team.name}
          initialMap={query.map}
          initialAgent={query.agent}
        />
      )}
      {tab === 'weapons' && <WeaponsTab team={team} stats={stats} query={query} />}
      {/* the coach's own boards: drawn on the full team (not patch-filtered: boards aren't numbers) */}
      {tab === 'playbook' && <PlaybookTab team={fullTeam} path={path} />}
      {tab === 'scouting' && <ScoutingReport team={team} stats={stats} />}
    </>
  )
}

function OverviewPage({ team, stats }: { team: TeamFile; stats: StatsFile | null | undefined }) {
  const { best } = rankMaps(team.map_pool) // the one best-map rule (mapRank.ts)
  const { note } = usePatch()
  const insights = useInsights(team.team.id)
  const league = insights?.baseline.sides
  const lgPistol = insights?.baseline.pistol
  // the league's pistol win % over both sides (each side's rate weighs the same: every map has one pistol per side)
  const leaguePistol = lgPistol?.attacker != null && lgPistol.defender != null ? (lgPistol.attacker + lgPistol.defender) / 2 : null
  // same wording on both sides: "250 of 475 rounds", then "league 52%" on its own line (never wrapped mid-phrase)
  const sideSub = (s: SideStat, lg: number | null | undefined) => (
    <>
      <span className="stat-line">{ofText(s.won, s.played, 'round')}</span>
      {lg != null && <span className="stat-line">league {pctText(lg)}</span>}
    </>
  )
  const events = team.sample.events
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            Team report · {leagueText(team.team)}
          </div>
          <h1>{team.team.name}</h1>
          <p className="lede">
            {note && <b className="patch-note">{note}: </b>}
            {plural(team.sample.maps, 'map')} · {plural(team.sample.series, 'match')} ·{' '}
            {events.length === 1 ? (
              eventParts(events[0]).join(' · ')
            ) : (
              <span className="lede-tip" title={events.join('\n')} data-tip={events.join('\n')} tabIndex={0} aria-label={`${plural(events.length, 'event')}: ${events.join(', ')}`}>
                {plural(events.length, 'event')}
              </span>
            )}{' '}
            · {monthRange(team.sample.first, team.sample.last)}
            {team.team.other_names.length > 0 && ` · also played as ${team.team.other_names.join(', ')}`}
          </p>
        </div>
        <a className="primary" href={href(team.team.id, 'utility')}>
          Open utility map
        </a>
      </div>

      {/* 'four' stays: the tour targets .stats.four; team.css makes this one five columns */}
      <section className="stats four ov-stats">
        <Stat k="Maps played" v={team.sample.maps} sub={`${plural(team.record.won, 'win')}, ${plural(team.record.lost, 'loss')}`} />
        <Stat
          k="Map win rate"
          v={team.sample.maps < MIN_MAPS ? '–' : pctText(team.record.win_pct)}
          tone={team.sample.maps >= MIN_MAPS && (team.record.win_pct ?? 0) >= 50 ? 'accent' : undefined}
          sub={
            best ? (
              <>
                Best on {mapName(best.map)} <span className="nowrap">({best.won}-{best.lost})</span>
              </>
            ) : (
              (sweepText(team.record) ?? 'Too few maps to rank')
            )
          }
        />
        <Stat k="Attack won" v={pctText(team.rounds.attack.pct)} sub={sideSub(team.rounds.attack, league?.attacker)} />
        <Stat k="Defense won" v={pctText(team.rounds.defense.pct)} sub={sideSub(team.rounds.defense, league?.defender)} />
        <Stat k="Pistols won" v={pctText(team.rounds.pistols.pct)} sub={sideSub(team.rounds.pistols, leaguePistol)} />
      </section>


      <Habits team={team} stats={stats} insights={insights} />
      <Overview team={team} />
    </>
  )
}
