// How a player is named across the Players pages: agent first ("Omen (v1c)") only when one agent is a real majority
// of their maps; a flex player is named by player ("mitch (flex)").

import { agentName } from '../../lib/data'

export type AgentCount = { agent: string; maps: number }

/** The agent they play on more than half their maps, or null for a flex player. */
export function signatureAgent(agents: AgentCount[], maps: number): string | null {
  const top = agents[0]
  return top && maps > 0 && top.maps * 2 > maps ? top.agent : null
}

/** Plain-text label for crumbs and titles: "Omen (v1c)" or "mitch". */
export function playerLabel(p: { name: string; agents: AgentCount[]; maps: number }): string {
  const a = signatureAgent(p.agents, p.maps)
  return a ? `${agentName(a)} (${p.name})` : p.name
}
