import type { GameFile } from './types'

// One fixed color per agent, so "the purple dots are Omen" holds across every
// game and every page. Picked to stay readable on the dark minimap.
const AGENT_COLORS: Record<string, string> = {
  astra: '#b77cff',
  breach: '#ff8a3d',
  brimstone: '#d9773f',
  chamber: '#e3c06a',
  clove: '#ff86d6',
  cypher: '#f2f2f2',
  deadlock: '#9fc4d4',
  fade: '#7a7cf0',
  gekko: '#b8ff4f',
  harbor: '#20c4b4',
  hush: '#c0a0ff',
  iso: '#8f6bff',
  jett: '#a6ecff',
  'kay/o': '#5aa2ff',
  killjoy: '#ffd51e',
  miks: '#ff6f91',
  neon: '#2f86ff',
  omen: '#6d5fd0',
  phoenix: '#ff6a33',
  raze: '#ffab2e',
  reyna: '#e04ae0',
  sage: '#52e6b6',
  skye: '#86d957',
  sova: '#4496ff',
  tejo: '#d4a463',
  veto: '#9aa6ff',
  viper: '#3fe07a',
  vyse: '#c48bd8',
  waylay: '#ffa6cc',
  yoru: '#4464e8',
}

export function agentColor(agent: string): string {
  if (AGENT_COLORS[agent]) return AGENT_COLORS[agent]
  let h = 0
  for (const ch of agent) h = (h * 31 + ch.charCodeAt(0)) % 360
  return `hsl(${h} 75% 65%)`
}

// Team colors in the Match Viewer: the scouted team = Cloud9 sky blue, the opponent = red, whatever the point of
// view. Agents are told apart by their icon, never by color, so an opponent's Neon is never blue.
export const US = '#00aeef'
export const THEM = '#ff5a3c'
export const teamColor = (teamId: string | null | undefined, scouted: string) => (teamId === scouted ? US : THEM)


/** "Cypher (sarie)": agent first, player second (tooltips and plain-text labels). */
export function whoText(game: GameFile, id: string): string {
  const p = game.players[id]
  return p ? `${p.agentName} (${p.name})` : '?'
}
