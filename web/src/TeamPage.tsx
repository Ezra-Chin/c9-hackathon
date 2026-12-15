// Full team page: header with the headline numbers, then Overview / Utility / Operator tabs.

import { useEffect, useState } from 'react'
import { loadTeam, mapName, monthYear, pctText, teamById, type TeamFile } from './data'
import { Overview } from './Overview'
import { TABS, type Tab } from './state'
import { UtilityTab } from './UtilityTab'
import { MatchViewer } from './match/MatchViewer'
import { Stat } from './ui'

export function TeamPage({ teamId, tab, onTab }: { teamId: string; tab: Tab; onTab: (t: Tab) => void }) {
  const summary = teamById(teamId)
  const [team, setTeam] = useState<TeamFile | null | undefined>(undefined)
  // App gives this component key={teamId}, so state starts fresh (undefined = loading) per team
  useEffect(() => {
    let live = true
    loadTeam(teamId).then((t) => live && setTeam(t))
    return () => {
      live = false
    }
  }, [teamId])

  if (!summary) return <p className="lede">That team isn't in the data.</p>
  if (team === undefined) return <p className="lede">Loading {summary.name}…</p>
  if (team === null) return <p className="lede">Couldn't load {summary.name}'s report.</p>

  const best = [...team.map_pool].filter((m) => m.played >= 3).sort((a, b) => (b.win_pct ?? 0) - (a.win_pct ?? 0))[0]
  const events = team.sample.events
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            Team report · {team.team.league} · {team.team.region}
          </div>
          <h1>{team.team.name}</h1>
          <p className="lede">
            {team.sample.maps} maps ({team.sample.series} matches, {team.sample.rounds.toLocaleString()} rounds) from{' '}
            {events.slice(0, 2).join(' and ')}
            {events.length > 2 && ` and ${events.length - 2} more`}, {monthYear(team.sample.first)} –{' '}
            {monthYear(team.sample.last)}.
            {team.team.other_names.length > 0 && ` Also played as ${team.team.other_names.join(', ')}.`}
          </p>
        </div>
        <button className="primary" onClick={() => onTab('utility')}>
          Open utility map
        </button>
      </div>

      <section className="stats four">
        <Stat
          k="Maps played"
          v={team.sample.maps}
          sub={`${team.record.won} wins, ${team.record.lost} losses`}
        />
        <Stat
          k="Map win rate"
          v={pctText(team.record.win_pct)}
          tone="accent"
          sub={best ? `Best on ${mapName(best.map)} (${best.won}-${best.lost}, 3+ maps)` : 'No map played 3+ times'}
        />
        <Stat
          k="Attack rounds won"
          v={pctText(team.rounds.attack.pct)}
          sub={`${team.rounds.attack.won} of ${team.rounds.attack.played} · pistols ${team.rounds.pistols.won} of ${team.rounds.pistols.played}`}
        />
        <Stat
          k="Defense rounds won"
          v={pctText(team.rounds.defense.pct)}
          sub={`${team.rounds.defense.won} of ${team.rounds.defense.played} rounds`}
        />
      </section>

      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={t.id === tab ? 'tab on' : 'tab'} onClick={() => onTab(t.id)}>
            {t.label}
            {t.soon && <span className="soon">soon</span>}
          </button>
        ))}
      </nav>

      {tab === 'overview' && <Overview team={team} />}
      {tab === 'utility' && <UtilityTab key={teamId} teamId={teamId} teamName={team.team.name} />}
      {tab === 'matches' && <MatchViewer key={teamId} teamId={teamId} />}
      {tab === 'operator' && (
        <div className="card empty">
          <h3>Operator profiler is coming soon</h3>
          <p>
            Who buys the Op, on which side and money, and where they get their kills from. The data is there (every
            kill has the weapon and both players' positions); the page isn't built yet.
          </p>
        </div>
      )}
    </>
  )
}
