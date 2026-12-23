// A player's name on the Players pages: "[icon] Breach (mitch)", their most-played agent first (lib/playerLabel.ts).

import { AgentWho } from '../../components/ui'
import { mainAgent, type AgentCount } from '../../lib/playerLabel'

export function PlayerWho({ name, agents, size = 26 }: { name: string; agents: AgentCount[]; size?: number }) {
  return <AgentWho agent={mainAgent(agents) ?? undefined} player={name} size={size} />
}
