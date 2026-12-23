// The naming rule on the Overview roster and the Scouting report: a player is named by their MOST-PLAYED agent in the
// current scope, player muted after it: "Breach (mitch)". (The shared label lives in features/players/playerLabel.ts;
// this is the same rule for the team pages.)

/** The agent with the most maps (first listed wins a tie); undefined when there are none. */
export function topAgent(agents: readonly { agent: string; maps: number }[]): string | undefined {
  let best: { agent: string; maps: number } | undefined
  for (const a of agents) if (!best || a.maps > best.maps) best = a
  return best?.agent
}
