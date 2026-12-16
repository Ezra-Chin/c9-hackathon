// Small shared UI pieces.

import type { ReactNode } from 'react'
import { AGENTS, MAPS, agentName } from './data'

export function Stat({ k, v, sub, tone }: { k: string; v: string | number; sub?: ReactNode; tone?: 'accent' | 'warm' }) {
  return (
    <div className="card stat">
      <div className="k">{k}</div>
      <div className={tone ? `v ${tone}` : 'v'}>{v}</div>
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

/** Agent first, player second: "[icon] Cypher (sarie)" for pages built from public aggregates. */
export function AgentWho({ agent, player, size = 26 }: { agent?: string; player: string; size?: number }) {
  if (!agent) return <b>{player}</b>
  return (
    <span className="agent-who">
      <AgentIcon agent={agent} size={size} />
      <span>
        <b>{agentName(agent)}</b> <span className="who-player">({player})</span>
      </span>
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

/** "Cloud9 GC › Matches › vs HIMMERS › Haven"; every crumb but the last is a link. */
export function Breadcrumbs({ items }: { items: { label: ReactNode; href?: string }[] }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((c, i) => (
        <span key={i} className="crumb">
          {i > 0 && <span className="crumb-sep">›</span>}
          {c.href && i < items.length - 1 ? <a href={c.href}>{c.label}</a> : <span className="crumb-here">{c.label}</span>}
        </span>
      ))}
    </nav>
  )
}

/** Minimap with callout labels; overlays (heatmap canvas, dots, rings) go in children. */
export function Minimap({ map, children, callouts = true }: { map: string; children?: ReactNode; callouts?: boolean }) {
  const ref = MAPS[map.toLowerCase()]
  return (
    <div className="minimap">
      {ref && <img className="base" src={ref.minimap} alt={`${ref.name} minimap`} />}
      {children}
      {callouts &&
        ref?.callouts.map((c) => (
          <div key={c.name} className="callout" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}>
            {c.name.toUpperCase()}
          </div>
        ))}
    </div>
  )
}

/** A percentage with its sample: "56% (123 of 220)". */
export function PctOf({ won, of, pct }: { won: number; of: number; pct: number | null }) {
  return (
    <>
      <b>{pct == null ? '–' : `${Math.round(pct)}%`}</b> <span className="dim small">({won} of {of})</span>
    </>
  )
}

/** "Coming soon" / "no data" card. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  )
}
