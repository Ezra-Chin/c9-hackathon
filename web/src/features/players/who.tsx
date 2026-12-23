// A player's name on the Players pages: "[icon] Omen (v1c)" for a one-agent player, "[two icons] mitch (flex)" for a
// flex player (see playerLabel.ts).

import { agentName } from '../../lib/data'
import { AgentIcon } from '../../components/ui'
import { signatureAgent, type AgentCount } from './playerLabel'

export function PlayerWho({ name, agents, maps, size = 26 }: { name: string; agents: AgentCount[]; maps: number; size?: number }) {
  const main = signatureAgent(agents, maps)
  if (main)
    return (
      <span className="agent-who">
        <AgentIcon agent={main} size={size} />
        <span>
          <b>{agentName(main)}</b> <span className="who-player">({name})</span>
        </span>
      </span>
    )
  return (
    <span className="agent-who">
      <FlexIcons agents={agents} size={size} />
      <span>
        <b>{name}</b>
        {agents.length > 1 && <span className="who-player"> (flex)</span>}
      </span>
    </span>
  )
}

/** Their two most-played agents, overlapped inside one icon's square so names stay aligned with one-agent rows. */
export function FlexIcons({ agents, size }: { agents: AgentCount[]; size: number }) {
  const top = agents.slice(0, 2)
  if (top.length === 0) return null
  if (top.length === 1) return <AgentIcon agent={top[0].agent} size={size} />
  const small = Math.round(size * 0.7)
  return (
    <span className="who-flex" style={{ width: size, height: size }}>
      {top.map((a) => (
        <AgentIcon key={a.agent} agent={a.agent} size={small} />
      ))}
    </span>
  )
}
