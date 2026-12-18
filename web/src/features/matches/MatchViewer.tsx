// Match Viewer: one game, round by round, on the minimap. Embedded in the Matches tab
// (#/team/{id}/matches/{seriesId}/{gameNo}?r=7); the round lives in the URL, the rest is local state.

import { useEffect, useState } from 'react'
import { agentColor, THEM, US } from './agents'
import { MatchMap } from './MatchMap'
import { itemTime, type Layer, type Selection } from './selection'
import { Details, FirstContactList, RoundStory } from './RoundStory'
import { ROUND_TYPE_TAG } from '../../lib/economy'
import { clock, type GameFile, type Round } from './types'
import { href } from '../../lib/state'
import { mapName, shortDate } from '../../lib/data'
import { AddToPlaybook } from '../playbook/AddToPlaybook'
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
  // the whole buy phase is one step on the slider (its length includes pauses, see clock())
  const tMin = r && (r.buyPhase > 0 || r.casts.some((c) => c.t < 0)) ? -1 : 0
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
          {halves(game.rounds).map((half, hi) => (
            <div key={hi} className="mv-half">
              {half.map((x) => {
                const won = x.winner === us
                const side = x.sides[us]
                return (
                  <button
                    key={x.n}
                    className={`mv-rbtn ${x.winner ? (won ? 'win' : 'loss') : 'unknown'} ${round === x.n ? 'on' : ''} ${x.n > 25 && x.n % 2 === 1 ? 'half' : ''}`}
                    onClick={() => onRound(x.n)}
                    title={`Round ${x.n}: ${side === 'attacker' ? 'attack' : 'defense'}, ${x.winner ? (won ? 'won' : 'lost') : 'no result'}${economyText(game, x)}`}
                  >
                    <b>{x.n}</b>
                    <span>{side === 'attacker' ? 'ATK' : side === 'defender' ? 'DEF' : '–'}</span>
                    {x.economy?.[us]?.type && <em className={`mv-rt rt-${x.economy[us].type}`}>{ROUND_TYPE_TAG[x.economy[us].type]}</em>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <div className="mv-strip-key">
          <i className="win" /> won <i className="loss" /> lost
          {game.rounds.some((x) => x.economy) && <span className="dim"> · tag = {game.teams.find((t) => t.id === us)?.name} buy</span>}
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
            <h2>{r ? `Round ${r.n} · ${r.sides[us] === 'attacker' ? 'attacking' : 'defending'}` : `All ${game.rounds.length} rounds`}</h2>
            {r?.economy && <BuyTags game={game} round={r} us={us} />}
            {r && (
              <span className="mv-head-end">
                <AddToPlaybook teamId={teamId} map={game.map.name.toLowerCase()} evidence={roundEvidence(game, r, teamId)} />
              </span>
            )}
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
            <span>color = agent · arrow = aim</span>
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
    </div>
  )
}

/** A round as Playbook evidence: one example (not a habit), told from the scouted team's side. */
function roundEvidence(game: GameFile, r: Round, teamId: string) {
  const scouted = game.teams.find((t) => t.id === teamId) ?? game.teams[0]
  const opp = game.teams.find((t) => t.id !== scouted.id)
  const side = r.sides[scouted.id]
  const buys = game.teams.map((t) => r.economy?.[t.id]?.type && `${t.name} ${ROUND_TYPE_TAG[r.economy[t.id].type!]}`).filter(Boolean)
  return {
    type: 'match_round' as const,
    title: `Round ${r.n} vs ${opp?.name ?? '?'} on ${mapName(game.map.name.toLowerCase())}`,
    stat: `${scouted.name} ${side === 'attacker' ? 'attacking' : 'defending'}, ${r.winner ? (r.winner === scouted.id ? 'won' : 'lost') : 'no result'}${buys.length ? ` · ${buys.join(' vs ')}` : ''}`,
    sample: `1 round, ${shortDate(game.date)}, ${game.event}: one example, not a habit`,
    route: href(teamId, 'matches', [game.seriesId, game.gameNumber], { r: r.n }),
    layer: null,
  }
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

/** First half, second half, overtime: each stays on one line in the round strip. */
const halves = (rounds: Round[]) => [rounds.filter((x) => x.n <= 12), rounds.filter((x) => x.n > 12 && x.n <= 24), rounds.filter((x) => x.n > 24)].filter((h) => h.length)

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

/** Shown instead of the viewer when the game can't be replayed (or the local API isn't answering). */
export function NoLocalData({ apiDown }: { apiDown: boolean }) {
  return (
    <div className="card mv-nodata">
      <h3>{apiDown ? "Recon's local API isn't answering" : 'No round-by-round data for this map'}</h3>
      {apiDown ? (
        <p>
          The Match Viewer reads the local database through Recon's API. Start Recon with <code>make dev</code> (it starts the API and the website
          together) and open this page again.
        </p>
      ) : (
        <p>
          GRID's feed for this map has no rounds the viewer can replay (for example a map GRID restarted, or a map whose minimap Recon doesn't know).
          The match result above still counts if the map passed validation.
        </p>
      )}
    </div>
  )
}
