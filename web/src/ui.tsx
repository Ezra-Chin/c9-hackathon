// Small shared UI pieces.

import type { ReactNode } from 'react'
import { AGENTS, agentName } from './data'

export function Stat({ k, v, sub, tone }: { k: string; v: string | number; sub?: string; tone?: 'accent' }) {
  return (
    <div className="card stat">
      <div className="k">{k}</div>
      <div className={tone === 'accent' ? 'v accent' : 'v'}>{v}</div>
      {sub && <div className="s">{sub}</div>}
    </div>
  )
}

const ROLE_CLASS: Record<string, string> = {
  Duelist: 'duelist',
  Initiator: 'initiator',
  Controller: 'controller',
  Sentinel: 'sentinel',
}

/** Agent portrait on a tile coloured by role (legend: see <RoleLegend/>). */
export function AgentIcon({ agent, size = 30 }: { agent: string; size?: number }) {
  const ref = AGENTS[agent]
  return (
    <span
      className={`agent-icon ${ROLE_CLASS[ref?.role ?? ''] ?? ''}`}
      style={{ width: size, height: size }}
      title={`${agentName(agent)}${ref ? ` (${ref.role})` : ''}`}
    >
      {ref ? <img src={ref.icon} alt={agentName(agent)} loading="lazy" /> : agentName(agent).slice(0, 2).toUpperCase()}
    </span>
  )
}

export function RoleLegend() {
  return (
    <div className="role-legend">
      {Object.entries(ROLE_CLASS).map(([role, cls]) => (
        <span key={role}>
          <i className={cls} />
          {role}
        </span>
      ))}
    </div>
  )
}

/** Orange "small sample" pill; every number in Recon should say how much data it rests on. */
export function SampleWarn({ children }: { children: ReactNode }) {
  return <span className="sample-warn">{children}</span>
}
