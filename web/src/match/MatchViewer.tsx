import { useEffect, useState } from 'react'
import { agentColor, THEM, US } from './agents'
import { MatchMap } from './MatchMap'
import { itemTime, type Layer, type Selection } from './selection'
import { Details, FirstContactList, RoundStory } from './RoundStory'
import { clock, loadGame, loadMatchIndex, type GameFile, type IndexEntry, type MatchIndex } from './types'
import './match.css'

const LAYERS: { id: Layer; label: string; hint: string }[] = [
  { id: 'utility', label: 'Utility', hint: 'every ability cast, where the caster stood' },
  { id: 'contact', label: 'First contact', hint: 'first kill + who was involved just before' },
  { id: 'kills', label: 'All kills', hint: 'killer → victim lines' },
  { id: 'spike', label: 'Spike', hint: 'plant / defuse / explosion' },
]

// Remember the view in the URL (#mv=2972883_1&r=5) so a link reopens the same round.
function readHash() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''))
  const r = p.get('r')
  const mv = p.get('mv')
  return { file: mv ? mv.replace(/(\.json)?$/, '.json') : undefined, round: r === 'all' ? ('all' as const) : r ? Number(r) : undefined, team: p.get('team') ?? undefined }
}

/** teamId given = embedded in a team page: only that team's games, and leave the URL alone. */
export function MatchViewer({ teamId }: { teamId?: string } = {}) {
  const [index, setIndex] = useState<MatchIndex | null | undefined>(undefined)
  const [initial] = useState(() => (teamId ? { file: undefined, round: undefined, team: teamId } : readHash()))
  const [file, setFileRaw] = useState<string | undefined>(initial.file)
  const [game, setGame] = useState<GameFile | null>(null)
  const [team, setTeam] = useState<string | undefined>(initial.team)
  const [round, setRoundRaw] = useState<number | 'all'>(initial.round ?? 1)
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ utility: true, contact: true, kills: false, spike: true })
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [time, setTime] = useState(999)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState<Selection | null>(null)
  // a new round or map always starts by showing the whole round
  const setRound = (n: number | 'all') => {
    setRoundRaw(n)
    setTime(999)
    setPlaying(false)
  }
  const setFile = (f: string | undefined) => {
    setFileRaw(f)
    setRoundRaw((n) => (n === 'all' ? n : 1))
    setTime(999)
    setPlaying(false)
  }

  useEffect(() => {
    loadMatchIndex().then((all) => {
      const ix = all && teamId ? { ...all, games: all.games.filter((g) => g.teams.some((t) => t.id === teamId)) } : all
      setIndex(ix)
      if (ix && !ix.games.some((g) => g.file === initial.file)) setFileRaw(ix.games[0]?.file)
    })
  }, [initial.file, teamId])

  useEffect(() => {
    if (!file) return
    let live = true
    loadGame(file).then((g) => {
      if (!live) return
      setGame(g)
      setHidden(new Set())
      setSelected(null)
    })
    return () => {
      live = false
    }
  }, [file])

  const entry = index?.games.find((g) => g.file === file)
  const focus = index?.focusTeams ?? []
  const us = game ? (team && game.teams.some((t) => t.id === team) ? team : (game.teams.find((t) => focus.includes(t.id)) ?? game.teams[0]).id) : ''
  const them = game?.teams.find((t) => t.id !== us)
  const r = game && round !== 'all' ? (game.rounds.find((x) => x.n === round) ?? game.rounds[0]) : null
  const tMin = r ? -Math.ceil(r.buyPhase) : 0
  const tMax = r ? Math.ceil(r.length) + 2 : 0

  // keep the URL in sync
  useEffect(() => {
    if (!file || teamId) return
    history.replaceState(null, '', `#mv=${file.replace(/\.json$/, '')}&r=${round}${team ? `&team=${team}` : ''}`)
  }, [file, round, team, teamId])

  // "play" walks the slider forward at 5x speed
  useEffect(() => {
    if (!playing || !r) return
    const id = setInterval(() => {
      setTime((t) => {
        const next = Math.min(t, tMax) + 0.5
        if (next >= tMax) setPlaying(false)
        return next
      })
    }, 100)
    return () => clearInterval(id)
  }, [playing, r, tMax])

  if (index === undefined) return <div className="mv-wrap mv-dim">Loading…</div>
  if (index === null) return <NoLocalData />
  if (index.games.length === 0)
    return (
      <div className="card empty">
        <h3>No match data for this team yet</h3>
        <p>
          Run <code>.venv/bin/python pipeline/build_match.py --team {teamId}</code> to build it (stays on this computer).
        </p>
      </div>
    )

  const series = groupSeries(index.games)
  const seriesGames = entry ? index.games.filter((g) => g.seriesId === entry.seriesId).sort((a, b) => a.gameNumber - b.gameNumber) : []
  const shownTime = Math.min(time, tMax)

  const select = (s: Selection) => {
    setSelected(s)
    if (r && s.round === r.n) {
      const t = itemTime(game!, s)
      if (t !== null && t > shownTime) setTime(t)
    }
  }

  return (
    <div className="mv-wrap">
      <div className="eyebrow">Match viewer · one game, round by round</div>
      <div className="page-head">
        <div>
          <h1>
            {game ? (
              <>
                <span style={{ color: US }}>{game.teams.find((t) => t.id === us)?.name}</span> vs{' '}
                <span style={{ color: THEM }}>{them?.name}</span> · {game.map.name}
              </>
            ) : (
              'Match viewer'
            )}
          </h1>
          {game && (
            <p className="lede">
              {game.event} · {game.stage} · {game.date} · map {game.gameNumber} ·{' '}
              <b>
                {game.teams.find((t) => t.id === us)?.score}–{them?.score}
              </b>{' '}
              {game.winner === us ? 'win' : 'loss'}
            </p>
          )}
        </div>
      </div>

      {/* ---------------- pickers */}
      <div className="card mv-pickers">
        <div>
          <div className="filter-label">MATCH</div>
          <select value={entry?.seriesId ?? ''} onChange={(e) => setFile(series.find((s) => s.id === e.target.value)?.games[0].file)}>
            {groupByEvent(series).map(([event, list]) => (
              <optgroup key={event} label={event}>
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.date} · {s.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div>
          <div className="filter-label">MAP</div>
          <div className="seg">
            {seriesGames.map((g) => (
              <button key={g.file} className={g.file === file ? 'on' : ''} onClick={() => setFile(g.file)}>
                {g.gameNumber}. {g.map} <span className="mv-score">{g.teams.map((t) => t.score).join('–')}</span>
              </button>
            ))}
          </div>
        </div>
        {game && (
          <div>
            <div className="filter-label">SCOUTING FROM</div>
            <div className="seg">
              {game.teams.map((t) => (
                <button key={t.id} className={t.id === us ? 'on' : ''} onClick={() => setTeam(t.id)}>
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {!game ? (
        <div className="mv-dim" style={{ marginTop: 24 }}>
          Loading map…
        </div>
      ) : (
        <>
          {/* ---------------- round strip */}
          <div className="card mv-rounds">
            <button className={`mv-all ${round === 'all' ? 'on' : ''}`} onClick={() => setRound('all')}>
              All rounds
            </button>
            <div className="mv-strip">
              {game.rounds.map((x) => {
                const won = x.winner === us
                const side = x.sides[us]
                return (
                  <button
                    key={x.n}
                    className={`mv-rbtn ${x.winner ? (won ? 'win' : 'loss') : 'unknown'} ${round === x.n ? 'on' : ''} ${x.n === 13 || (x.n > 24 && x.n % 2 === 1) ? 'half' : ''}`}
                    onClick={() => setRound(x.n)}
                    title={`Round ${x.n}: ${side === 'attacker' ? 'attack' : 'defense'}, ${x.winner ? (won ? 'won' : 'lost') : 'no result'}`}
                  >
                    <b>{x.n}</b>
                    <span>{side === 'attacker' ? 'ATK' : side === 'defender' ? 'DEF' : '–'}</span>
                  </button>
                )
              })}
            </div>
            <div className="mv-strip-key">
              <i className="win" /> won <i className="loss" /> lost
            </div>
          </div>

          <div className="mv-body">
            {/* ---------------- map column */}
            <div className="card mv-map-card">
              <div className="mv-map-head">
                <h2>{r ? `Round ${r.n} · ${r.sides[us] === 'attacker' ? 'attacking' : 'defending'}` : `All ${game.rounds.length} rounds`}</h2>
                <div className="mv-layers">
                  {LAYERS.map((l) => (
                    <label key={l.id} title={l.hint} className={layers[l.id] ? 'on' : ''}>
                      <input type="checkbox" checked={layers[l.id]} onChange={() => setLayers({ ...layers, [l.id]: !layers[l.id] })} />
                      {l.label}
                    </label>
                  ))}
                </div>
              </div>

              <MatchMap
                game={game}
                rounds={r ? [r] : game.rounds}
                allRounds={!r}
                layers={layers}
                hidden={hidden}
                time={shownTime}
                us={us}
                selected={selected}
                onSelect={select}
              />

              {r && (
                <div className="mv-slider">
                  <button className="mv-play" onClick={() => (shownTime >= tMax ? (setTime(tMin), setPlaying(true)) : setPlaying(!playing))}>
                    {playing ? '❚❚' : '▶'}
                  </button>
                  <input type="range" min={tMin} max={tMax} step={0.5} value={shownTime} onChange={(e) => (setPlaying(false), setTime(Number(e.target.value)))} />
                  <span className="mv-clock">{shownTime >= tMax ? 'end' : clock(shownTime)}</span>
                </div>
              )}

              <div className="mv-legend">
                <span>
                  <i className="mv-shape circle" style={{ background: US }} /> {game.teams.find((t) => t.id === us)?.name}
                </span>
                <span>
                  <i className="mv-shape diamond" style={{ background: THEM }} /> {them?.name}
                </span>
                <span>colour = agent · arrow = aim</span>
                <span>
                  <b className="mv-x">✕</b> death · <i className="mv-ring" /> involved in first contact
                </span>
                <span>
                  <i className="mv-shape diamond" style={{ background: '#ff9a3c' }} /> plant <i className="mv-shape diamond" style={{ background: '#52e6b6' }} /> defuse
                </span>
              </div>

              <AgentToggles game={game} us={us} hidden={hidden} setHidden={setHidden} />
            </div>

            {/* ---------------- story column */}
            <div className="mv-side">
              <Details game={game} sel={selected} us={us} />
              <div className="card mv-story-card">
                <h3>{r ? 'Round story' : 'First contact, every round'}</h3>
                {r ? (
                  <RoundStory game={game} round={r} us={us} hidden={hidden} time={shownTime} selected={selected} onSelect={select} />
                ) : (
                  <FirstContactList game={game} us={us} selected={selected} onSelect={select} onOpen={(n) => setRound(n)} />
                )}
              </div>
            </div>
          </div>

          <p className="footnote">
            <b>What the positions mean.</b> The data only tells us where players are at the moment something happens (an ability, a shot, a
            kill, a plant). There is no continuous tracking, so we can't show paths. A utility dot is where the caster was standing when
            they used it, not where the ability landed; the arrow shows which way they were looking. "First contact" is the round's first
            kill; players are marked as involved if they dealt or took damage or used an ability in the {game.settings.involvedWindowS} s
            before it. Times are from when the barriers drop ("buy" = buy phase). Source: GRID match data + ability supplement, shown
            locally only.
          </p>
        </>
      )}
    </div>
  )
}

function AgentToggles({ game, us, hidden, setHidden }: { game: GameFile; us: string; hidden: Set<string>; setHidden: (s: Set<string>) => void }) {
  const toggle = (pid: string) => {
    const next = new Set(hidden)
    if (next.has(pid)) next.delete(pid)
    else next.add(pid)
    setHidden(next)
  }
  const teams = [...game.teams].sort((a) => (a.id === us ? -1 : 1))
  return (
    <div className="mv-agents">
      {teams.map((t) => {
        const players = Object.entries(game.players).filter(([, p]) => p.team === t.id)
        const ids = players.map(([id]) => id)
        const allOn = ids.every((id) => !hidden.has(id))
        return (
          <div key={t.id} className="mv-agent-team">
            <div className="filter-label">
              <i className={`mv-shape ${t.id === us ? 'circle' : 'diamond'}`} style={{ background: t.id === us ? US : THEM }} /> {t.name}
              <button
                className="mv-mini"
                onClick={() => {
                  const next = new Set(hidden)
                  ids.forEach((id) => (allOn ? next.add(id) : next.delete(id)))
                  setHidden(next)
                }}
              >
                {allOn ? 'hide all' : 'show all'}
              </button>
            </div>
            <div className="mv-agent-list">
              {players
                .sort((a, b) => a[1].agentName.localeCompare(b[1].agentName))
                .map(([id, p]) => (
                  <label key={id} className={hidden.has(id) ? 'off' : ''}>
                    <input type="checkbox" checked={!hidden.has(id)} onChange={() => toggle(id)} />
                    <i className={`mv-shape ${t.id === us ? 'circle' : 'diamond'}`} style={{ background: agentColor(p.agent) }} />
                    <b style={{ color: agentColor(p.agent) }}>{p.agentName}</b> <span className="who-player">{p.name}</span>
                  </label>
                ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function NoLocalData() {
  return (
    <div className="mv-wrap">
      <div className="eyebrow">Match viewer</div>
      <h1>Match Viewer runs locally with the GRID data</h1>
      <div className="card mv-nodata">
        <p>
          This view replays a single game event by event, so it needs the raw GRID match data. That data is licensed for the hackathon only
          and can't be published, so it isn't part of this website.
        </p>
        <p>To try it on your own machine:</p>
        <ol>
          <li>
            Clone the GRID data next to this project as <code>grid-data/</code>.
          </li>
          <li>
            Run <code>.venv/bin/python pipeline/build_match.py</code> (writes <code>web/local-data/match/</code>, which is git-ignored).
          </li>
          <li>
            Start <code>npm run dev</code> in <code>web/</code> and open this page again.
          </li>
        </ol>
      </div>
    </div>
  )
}

interface SeriesOpt {
  id: string
  date: string
  event: string
  label: string
  games: IndexEntry[]
}

function groupSeries(games: IndexEntry[]): SeriesOpt[] {
  const by = new Map<string, IndexEntry[]>()
  for (const g of games) by.set(g.seriesId, [...(by.get(g.seriesId) ?? []), g])
  return [...by.entries()]
    .map(([id, gs]) => {
      gs.sort((a, b) => a.gameNumber - b.gameNumber)
      const g = gs[0]
      const wins = new Map<string, number>()
      gs.forEach((x) => wins.set(x.winner, (wins.get(x.winner) ?? 0) + 1))
      const [a, b] = g.teams
      return {
        id,
        date: g.date,
        event: g.event,
        label: `${a.name} ${wins.get(a.id) ?? 0}–${wins.get(b.id) ?? 0} ${b.name} (${g.stage})`,
        games: gs,
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))
}

function groupByEvent(series: SeriesOpt[]): [string, SeriesOpt[]][] {
  const by = new Map<string, SeriesOpt[]>()
  for (const s of series) by.set(s.event, [...(by.get(s.event) ?? []), s])
  return [...by.entries()]
}
