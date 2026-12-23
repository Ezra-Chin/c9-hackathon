// THE naming rule for a player, everywhere: their most-played agent in the current scope first, player muted in
// parentheses ("Breach (mitch)"), with that agent's icon. No majority threshold, no "(flex)".

import { agentName } from './data'

export type AgentCount = { agent: string; maps: number }

/** Their most-played agent (first on ties, lists come sorted by maps), or null with no agent data. */
export function mainAgent(agents: AgentCount[]): string | null {
  let top: AgentCount | null = null
  for (const a of agents) if (!top || a.maps > top.maps) top = a
  return top?.agent ?? null
}

/** Plain-text label for crumbs, titles and selects: "Breach (mitch)", or just "mitch" with no agent data. */
export function playerLabel(p: { name: string; agents: AgentCount[] }): string {
  const a = mainAgent(p.agents)
  return a ? `${agentName(a)} (${p.name})` : p.name
}
