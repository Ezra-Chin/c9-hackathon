// Matches tab: full match history (results = aggregates, works on the public site), and the match page:
// map tabs, the round-by-round Match Viewer and the per-game Utility view (both local-only: per-event data).

import { useEffect, useMemo, useState } from 'react'
import { mapName, shortDate, type RecentSeries, type TeamFile } from '../../lib/data'
import { GameView, NoLocalData } from './MatchViewer'
import { MatchUtility } from './MatchUtility'
import { loadGame, loadMatchIndex, type GameFile, type MatchIndex } from './types'
import { href, navigate } from '../../lib/state'
import { Empty } from '../../components/ui'
import { inSel, majorLabel, majorOf, patchKey, patchLabel } from '../../lib/patch'
import { usePatch } from '../../lib/patchContext'

// the local match index is ~1 MB with every team built; fetch it once per session
let indexPromise: Promise<MatchIndex | null> | null = null
const matchIndex = () => (indexPromise ??= loadMatchIndex())

function useMatchIndex() {
  const [ix, setIx] = useState<MatchIndex | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    matchIndex().then((x) => live && setIx(x))
    return () => {
      live = false
    }
  }, [])
  return ix
}

export function MatchesTab({ team, fullTeam, path, query }: { team: TeamFile; fullTeam: TeamFile; path: string[]; query: Record<string, string> }) {
  const [sid, game, view] = path
  if (!sid) return <History team={team} query={query} />
  // a match page opens even if its patch is filtered out (links from elsewhere); the header says the patch
  const s = fullTeam.history.find((x) => x.series_id === sid)
  if (!s) return <Empty title="That match isn't in this team's data">It may have no valid maps (see the validation report).</Empty>
  const g = game ? Number(game) : s.maps[0]?.game
  return <MatchPage key={`${sid}/${g}`} team={team} s={s} gameNo={g ?? 1} view={view === 'utility' ? 'utility' : 'viewer'} query={query} />
}

// ---------------------------------------------------------------- history list

function History({ team, query }: { team: TeamFile; query: Record<string, string> }) {
  const ix = useMatchIndex()
  const { note } = usePatch()
  const [event, setEvent] = useState('')
  const local = useMemo(() => new Set(ix?.games.map((g) => g.seriesId) ?? []), [ix])
  const events = [...new Set(team.history.map((s) => s.event))]
  const filtered = team.history.filter((s) => !event || s.event === event)
  // sort: date (newest first, default) or patch (newest patch first, then date); optional big-patch headers
  const sort = query.sort === 'patch' ? 'patch' : 'date'
  const grouped = query.group === 'patch'
  const list = sort === 'patch' || grouped ? [...filtered].sort((a, b) => patchKey(b.patch) - patchKey(a.patch) || (a.date < b.date ? 1 : -1)) : filtered
  const maps = list.reduce((n, s) => n + s.maps.length, 0)
  const won = list.filter((s) => s.maps_won > s.maps_lost).length
  const lost = list.filter((s) => s.maps_won < s.maps_lost).length
  const id = team.team.id
  const setQ = (patch: Record<string, string | undefined>) => navigate(href(id, 'matches', [], { ...query, ...patch }), true)
  const groups: { major: string | null; rows: RecentSeries[] }[] = []
  for (const s of list) {
    const major = grouped ? majorOf(s.patch) : null
    if (!groups.length || groups[groups.length - 1].major !== major) groups.push({ major, rows: [] })
    groups[groups.length - 1].rows.push(s)
  }

  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>Match history</h2>
          <div className="dim small">
            {note && <b className="patch-note">{note}: </b>}
            {list.length} matches ({won} won, {lost} lost{list.length - won - lost ? `, ${list.length - won - lost} level` : ''}) · {maps} validated maps ·
            scores are from {team.team.name}'s side · click a match to open it round by round
          </div>
        </div>
        <div className="mt-controls">
          <span className="filter-label">SORT</span>
          <div className="seg">
            <button className={sort === 'date' ? 'on' : ''} onClick={() => setQ({ sort: undefined })}>
              Date
            </button>
            <button className={sort === 'patch' ? 'on' : ''} onClick={() => setQ({ sort: 'patch' })}>
              Patch
            </button>
          </div>
          <label className="mt-group">
            <input type="checkbox" checked={grouped} onChange={() => setQ({ group: grouped ? undefined : 'patch' })} /> Group by big patch
          </label>
        <select value={event} onChange={(e) => setEvent(e.target.value)}>
          <option value="">All events ({team.history.length})</option>
          {events.map((e) => (
            <option key={e} value={e}>
              {e} ({team.history.filter((s) => s.event === e).length})
            </option>
          ))}
        </select>
        </div>
      </div>
      <div className="card match-table">
        <div className="mt-row mt-head">
          <span>Date</span>
          <span>Patch</span>
          <span>Event · stage</span>
          <span>Opponent</span>
          <span>Series</span>
          <span>Maps ({team.team.name} score first)</span>
          <span />
        </div>
        {groups.map((g) => [
          g.major !== null && (
            <div key={`h${g.major}`} className="mt-group-head">
              {majorLabel(g.major)} <span className="dim small">
                {g.rows.length} {g.rows.length === 1 ? 'match' : 'matches'} · {g.rows.reduce((n, s) => n + s.maps.length, 0)} maps
              </span>
            </div>
          ),
          ...g.rows.map((s) => {
          const res = s.maps_won > s.maps_lost ? 'win' : s.maps_won < s.maps_lost ? 'loss' : 'draw'
          const patches = [...new Set(s.maps.map((m) => m.patch ?? '?'))]
          return (
            <a key={s.series_id} className="mt-row" href={href(id, 'matches', [s.series_id, s.maps[0]?.game ?? 1])}>
              <span className="mono small">{shortDate(s.date)}</span>
              <span className="mono small patch-cell">{patches.map(patchLabel).join(' / ')}</span>
              <span className="small">
                {s.event}
                {s.stage && <span className="dim"> · {s.stage}</span>}
              </span>
              <span className="name">vs {s.opponent.name}</span>
              <span>
                <span className={`wl ${res}`}>{res === 'win' ? 'W' : res === 'loss' ? 'L' : 'D'}</span>
                <span className="score">
                  {s.maps_won}–{s.maps_lost}
                </span>
              </span>
              <span className="mt-maps">
                {s.maps.map((m) => (
                  <span
                    key={m.game}
                    title={`Patch ${patchLabel(m.patch)}`}
                    className={m.won ? 'map-chip win' : 'map-chip loss'}
                    onClick={(e) => {
                      e.preventDefault()
                      navigate(href(id, 'matches', [s.series_id, m.game ?? 1]))
                    }}
                  >
                    {mapName(m.map)} {m.score}–{m.opp_score}
                  </span>
                ))}
              </span>
              <span className="dim small">{import.meta.env.DEV && local.has(s.series_id) ? '▶ replay' : ''}</span>
            </a>
          )
          }),
        ])}
      </div>
      <p className="footnote">
        Only maps that passed Recon's validation are listed, so a best-of-3 can show fewer than 3 maps (see <code>pipeline/out/validation_report.md</code>
        ). Results are public match outcomes; the round-by-round replay behind each match runs locally only.
      </p>
    </section>
  )
}

// ---------------------------------------------------------------- one match

function MatchPage({
  team,
  s,
  gameNo,
  view,
  query,
}: {
  team: TeamFile
  s: RecentSeries
  gameNo: number
  view: 'viewer' | 'utility'
  query: Record<string, string>
}) {
  const id = team.team.id
  const ix = useMatchIndex()
  const file = `${s.series_id}_${gameNo}.json`
  const available = ix?.games.some((g) => g.file === file)
  const [game, setGame] = useState<GameFile | null | undefined>(undefined)
  useEffect(() => {
    if (!available) return
    let live = true
    loadGame(file).then((g) => live && setGame(g))
    return () => {
      live = false
    }
  }, [file, available])

  const m = s.maps.find((x) => x.game === gameNo)
  const { sel } = usePatch()
  const res = s.maps_won > s.maps_lost ? 'Won' : s.maps_won < s.maps_lost ? 'Lost' : 'Drew'
  const round = query.r === 'all' ? 'all' : query.r ? Number(query.r) : 1

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            {s.event}
            {s.stage && ` · ${s.stage}`} · {shortDate(s.date)} · Patch {patchLabel(m?.patch ?? s.patch)}
            {!inSel(sel, m?.patch) && <span className="tag">outside the patch filter</span>}
          </div>
          <h1>
            {team.team.name} vs {s.opponent.name}
          </h1>
          <p className="lede">
            {res} the series <b>{s.maps_won}–{s.maps_lost}</b>
            {m && (
              <>
                {' '}
                · Map {m.game}, {mapName(m.map)}: <b className={m.won ? 'txt-win' : 'txt-loss'}>{m.score}–{m.opp_score}</b> {m.won ? 'win' : 'loss'}
                {m.first_side && ` (started on ${m.first_side === 'attacker' ? 'attack' : 'defense'})`}
              </>
            )}
          </p>
        </div>
        {view === 'viewer' ? (
          <a className="primary" href={href(id, 'matches', [s.series_id, gameNo, 'utility'])}>
            Utility in this map →
          </a>
        ) : (
          <a className="primary ghost" href={href(id, 'matches', [s.series_id, gameNo])}>
            ← Round by round
          </a>
        )}
      </div>

      <div className="map-tabs">
        {s.maps.map((x) => (
          <a
            key={x.game}
            href={href(id, 'matches', [s.series_id, x.game ?? 1, ...(view === 'utility' ? ['utility'] : [])])}
            className={`map-tab ${x.won ? 'win' : 'loss'} ${x.game === gameNo ? 'on' : ''}`}
          >
            <span className="map-tab-n">Map {x.game}</span>
            <b>{mapName(x.map)}</b>
            <span className="map-tab-score">
              {x.score}–{x.opp_score} {x.won ? 'W' : 'L'}
            </span>
            <span className="map-tab-patch">{patchLabel(x.patch)}</span>
          </a>
        ))}
        <div className="map-tabs-views seg">
          <a className={view === 'viewer' ? 'on' : ''} href={href(id, 'matches', [s.series_id, gameNo])}>
            Round by round
          </a>
          <a className={view === 'utility' ? 'on' : ''} href={href(id, 'matches', [s.series_id, gameNo, 'utility'])}>
            Utility
          </a>
        </div>
      </div>

      {ix === undefined || (available && game === undefined) ? (
        <p className="lede" style={{ marginTop: 20 }}>
          Loading the game…
        </p>
      ) : !available || !game ? (
        <NoLocalData teamId={id} publicSite={!import.meta.env.DEV || ix === null} />
      ) : view === 'utility' ? (
        <MatchUtility game={game} teamId={id} />
      ) : (
        <GameView
          key={file}
          game={game}
          teamId={id}
          round={round}
          onRound={(r) => navigate(href(id, 'matches', [s.series_id, gameNo], { r }), true)}
        />
      )}
    </>
  )
}
