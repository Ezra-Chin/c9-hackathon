// Agent first, player second: coaches read "Cypher (sarie)", not "sarie (Cypher)".
import { THEM, US } from './agents'
import type { GameFile } from './types'

/** "Cypher (sarie)": agent in its team's color (`us` = the scouted team, blue), player name small and muted. */
export function Who({ game, id, us }: { game: GameFile; id: string; us: string }) {
  const p = game.players[id]
  if (!p) return <b>?</b>
  return (
    <span className="who">
      <b style={{ color: p.team === us ? US : THEM }}>{p.agentName}</b> <span className="who-player">({p.name})</span>
    </span>
  )
}
