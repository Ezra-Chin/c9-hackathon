// Match Viewer: one game, round by round, on the minimap. Embedded in the Matches tab
// (#/team/{id}/matches/{seriesId}/{gameNo}?r=7); the round lives in the URL, the rest is local state.

import { useEffect, useState } from 'react'
import { agentColor, THEM, US } from './agents'
import { MatchMap } from './MatchMap'
import { itemTime, type Layer, type Selection } from './selection'
import { Details, FirstContactList, RoundStory } from './RoundStory'
import { ROUND_TYPE_TAG } from '../../lib/economy'
import { clock, type GameFile, type Round } from './types'
import './match.css'

const LAYERS: { id: Layer; label: string; hint: string }[] = [
  { id: 'utility', label: 'Utility', hint: 'every ability cast, where the caster stood' },
  { id: 'contact', label: 'First contact', hint: 'first kill + who was involved just before' },
  { id: 'kills', label: 'All kills', hint: 'killer → victim lines' },
  { id: 'spike', label: 'Spike', hint: 'plant / defuse / explosion' },
]

/** The round-by-round viewer for one loaded game. `teamId` = the team being scouted ("us"). */
export function GameView({
  game,
  teamId,
  round,
  onRound,
}: {
  game: GameFile
  teamId: string
  round: number | 'all'
  onRound: (r: number | 'all') => void
}) {
  const [team, setTeam] = useState(teamId)
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ utility: true, contact: true, kills: false, spike: true })
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [time, setTime] = useState(999)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState<Selection | null>(null)
  // a new round always starts by showing the whole round (React's "adjust state when a prop changes" pattern)
  const [shownRound, setShownRound] = useState(round)
  if (shownRound !== round) {
    setShownRound(round)
    setTime(999)
    setPlaying(false)
  }

  const us = game.teams.some((t) => t.id === team) ? team : game.teams[0].id
  const them = game.teams.find((t) => t.id !== us)
  const r = round !== 'all' ? (game.rounds.find((x) => x.n === round) ?? game.rounds[0]) : null
  const tMin = r ? -Math.ceil(r.buyPhase) : 0
  const tMax = r ? Math.ceil(r.length) + 2 : 0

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

  const shownTime = Math.min(time, tMax)
  const select = (s: Selection) => {
    setSelected(s)
    if (r && s.round === r.n) {
      const t = itemTime(game, s)
      if (t !== null && t > shownTime) setTime(t)
    }
  }

  return (
    <div className="mv-embed">
      {/* ---------------- round strip */}
      <div className="card mv-rounds">
        <button className={`mv-all ${round === 'all' ? 'on' : ''}`} onClick={() => onRound('all')}>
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
                onClick={() => onRound(x.n)}
                title={`Round ${x.n}: ${side === 'attacker' ? 'attack' : 'defense'}, ${x.winner ? (won ? 'won' : 'lost') : 'no result'}${economyText(game, x)}`}
              >
                <b>{x.n}</b>
                <span>{side === 'attacker' ? 'ATK' : side === 'defender' ? 'DEF' : '–'}</span>
                {x.economy?.[us]?.type && (
                  <em className={`mv-rt rt-${x.economy[us].type}`}>{ROUND_TYPE_TAG[x.economy[us].type]}</em>
                )}
              </button>
            )
          })}
        </div>
        <div className="mv-strip-key">
          <i className="win" /> won <i className="loss" /> lost
          {game.rounds.some((x) => x.economy) && <span className="dim"> · tag = their buy (eco / force / full)</span>}
        </div>
      </div>
      <div className="mv-from">
        <span className="filter-label">POINT OF VIEW</span>
        <div className="seg" title="Whose rounds are won/lost, circles vs diamonds">
          {game.teams.map((t) => (
            <button key={t.id} className={t.id === us ? 'on' : ''} onClick={() => setTeam(t.id)}>
              {t.name}
              {t.id !== teamId && ' (opponent)'}
            </button>
          ))}
        </div>
      </div>

      <div className="mv-body">
        {/* ---------------- map column */}
        <div className="card mv-map-card">
          <div className="mv-map-head">
            <h2>
              {r ? `Round ${r.n} · ${r.sides[us] === 'attacker' ? 'attacking' : 'defending'}` : `All ${game.rounds.length} rounds`}
              {r?.economy && <BuyTags game={game} round={r} us={us} />}
              {game.patch && <span className="mv-patch">patch {game.patch}</span>}
            </h2>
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
              <FirstContactList game={game} us={us} selected={selected} onSelect={select} onOpen={(n) => onRound(n)} />
            )}
          </div>
        </div>
      </div>

      <p className="footnote">
        <b>What the positions mean.</b> The data only tells us where players are at the moment something happens (an ability, a shot, a kill,
        a plant). There is no continuous tracking, so we can't show paths. A utility dot is where the caster was standing when they used it,
        not where the ability landed; the arrow shows which way they were looking. "First contact" is the round's first kill; players are
        marked as involved if they dealt or took damage or used an ability in the {game.settings.involvedWindowS} s before it. Times are from
        when the barriers drop ("buy" = buy phase). Source: GRID match data + ability supplement, shown locally only.
      </p>
    </div>
  )
}

/** "Cloud9 FULL vs NRG ECO" for the selected round. */
function BuyTags({ game, round, us }: { game: GameFile; round: Round; us: string }) {
  const teams = [...game.teams].sort((a) => (a.id === us ? -1 : 1))
  return (
    <span className="mv-buys">
      {teams.map((t, i) => {
        const e = round.economy?.[t.id]
        if (!e?.type) return null
        return (
          <span key={t.id} title={e.avg != null ? `average loadout ${e.avg.toLocaleString('en-US')} per player at the end of the buy phase` : undefined}>
            {i > 0 && <span className="dim"> vs </span>}
            <span className="mv-buy-team">{t.name}</span> <em className={`mv-rt rt-${e.type}`}>{ROUND_TYPE_TAG[e.type]}{e.bonus ? ' · BONUS' : ''}</em>
          </span>
        )
      })}
    </span>
  )
}

function economyText(game: GameFile, r: Round): string {
  if (!r.economy) return ''
  const parts = game.teams.map((t) => {
    const e = r.economy?.[t.id]
    return e?.type ? `${t.name} ${ROUND_TYPE_TAG[e.type]}${e.bonus ? ' (bonus)' : ''}${e.avg != null ? ` ~${e.avg.toLocaleString('en-US')}/player` : ''}` : null
  })
  return parts.some(Boolean) ? ` · ${parts.filter(Boolean).join(' vs ')}` : ''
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

/** Shown instead of the viewer when the per-event files aren't there (public site, or not built yet). */
export function NoLocalData({ teamId, publicSite }: { teamId: string; publicSite: boolean }) {
  return (
    <div className="card mv-nodata">
      <h3>{publicSite ? 'The round-by-round viewer runs locally with the GRID data' : 'No round-by-round data built for this match yet'}</h3>
      {publicSite ? (
        <>
          <p>
            This view replays a single game event by event, so it needs the raw GRID match data. That data is licensed for the hackathon only and
            can't be published, so it isn't part of this website. The results above and every other tab are built from aggregates and work here.
          </p>
          <p>To try it on your own machine:</p>
          <ol>
            <li>
              Clone the GRID data next to this project as <code>grid-data/</code>.
            </li>
            <li>
              Run <code>.venv/bin/python pipeline/build_match.py --team {teamId}</code> (writes <code>web/local-data/match/</code>, which is
              git-ignored).
            </li>
            <li>
              Start <code>npm run dev</code> in <code>web/</code> and open this page again.
            </li>
          </ol>
        </>
      ) : (
        <p>
          Run <code>.venv/bin/python pipeline/build_match.py --team {teamId}</code> (or <code>--all</code>) to build it. It stays on this computer
          (<code>web/local-data/</code> is git-ignored).
        </p>
      )}
    </div>
  )
}
