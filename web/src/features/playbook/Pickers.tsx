// Small pickers shared by the toolbar options and the inspector: team, agent, ability, colour.

import { AgentIcon } from '../../components/ui'
import { agentName } from '../../lib/data'
import { footprintOf, kitOf } from './abilities'
import { PALETTE, TEAM_COLOUR, utilOf } from './shapes'
import type { Team } from './types'

export function TeamToggle({ value, onChange }: { value: Team; onChange: (t: Team) => void }) {
  return (
    <div className="seg pb-team" title="Blue ring = our team, red ring = the team we scout">
      {(['us', 'them'] as Team[]).map((t) => (
        <button key={t} className={value === t ? 'on' : ''} onClick={() => onChange(t)}>
          <i className="pb-swatch" style={{ background: TEAM_COLOUR[t] }} />
          {t === 'us' ? 'Us' : 'Them'}
        </button>
      ))}
    </div>
  )
}

export function AgentPick({ agent, on, onPick }: { agent: string; on: boolean; onPick: (a: string) => void }) {
  return (
    <button className={on ? 'pb-agent on' : 'pb-agent'} onClick={() => onPick(agent)} title={agentName(agent)}>
      <AgentIcon agent={agent} size={28} />
    </button>
  )
}

/** An agent's abilities (C Q E X) as icon buttons, named like the Utility tab. Footprint colour underlines each. */
export function AbilityPick({ agent, value, onPick }: { agent: string; value: string; onPick: (id: string) => void }) {
  return (
    <div className="seg pb-abilities">
      {kitOf(agent).map((k) => (
        <button key={k.id} className={value === k.id ? 'on' : ''} onClick={() => onPick(k.id)} title={`${agentName(agent)} · ${k.name} (${k.key}) · draws as ${utilOf(footprintOf(k.id)).label.toLowerCase()}`}>
          <img className="pb-ab-icon" src={k.icon} alt="" style={{ borderColor: utilOf(footprintOf(k.id)).stroke }} />
          <span className="pb-ab-key">{k.key}</span>
          {k.name}
        </button>
      ))}
    </div>
  )
}

export function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="pb-swatches">
      {PALETTE.map((c) => (
        <button key={c} className={value === c ? 'on' : ''} style={{ background: c }} onClick={() => onChange(c)} aria-label={`color ${c}`} />
      ))}
    </div>
  )
}
