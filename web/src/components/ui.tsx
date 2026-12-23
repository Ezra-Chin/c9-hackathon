// Small shared UI pieces.

import { useState, type ReactNode } from 'react'
import { CalloutLabels } from './CalloutLabels'
import { AGENTS, MAPS, agentName, isImageLoaded, markImageLoaded } from '../lib/data'
import { num } from '../lib/text'

export function Stat({ k, v, sub, tone }: { k: string; v: string | number; sub?: ReactNode; tone?: 'accent' | 'warm' }) {
  return (
    <div className="card stat">
      <div className="k">{k}</div>
      <div className={tone ? `v ${tone}` : 'v'}>{typeof v === 'number' ? num(v) : v}</div>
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

/** Agent portrait on a tile colored by role (legend: see <RoleLegend/>). Until the portrait has loaded the tile
 *  stays neutral, so a slow first load never shows a bare colored square (bootstrap() warms these images). */
export function AgentIcon({ agent, size = 30 }: { agent: string; size?: number }) {
  const ref = AGENTS[agent]
  const [loadedSrc, setLoadedSrc] = useState('')
  const loaded = !ref || loadedSrc === ref.icon || isImageLoaded(ref.icon)
  return (
    <span
      className={`agent-icon ${loaded ? (ROLE_CLASS[ref?.role ?? ''] ?? '') : 'loading'}`}
      style={{ width: size, height: size }}
      title={`${agentName(agent)}${ref ? ` (${ref.role})` : ''}`}
    >
      {ref ? (
        <img
          src={ref.icon}
          alt={agentName(agent)}
          onLoad={() => {
            markImageLoaded(ref.icon)
            setLoadedSrc(ref.icon)
          }}
        />
      ) : (
        agentName(agent).slice(0, 2).toUpperCase()
      )}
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

/** The one small-sample tag: a quiet "small sample" pill right after the number or name it qualifies.
 *  It reads the same on every page; a reason passed as text ("3 maps", "few kills") becomes its hover text. */
export function SampleWarn({ children }: { children?: ReactNode }) {
  const why = typeof children === 'string' && children !== 'small sample' ? children : ''
  return (
    <span className="sample-warn" title={why ? `Small sample: ${why}` : 'Small sample'}>
      small sample
    </span>
  )
}

/** Short facts on one line, "Aug 30, 2025 · patch 11.00 · VCT Americas": the dots sit in the gaps (CSS), so a fact
 *  that wraps starts its line clean and no line ends on a stray "·". Empty facts are left out. */
export function Facts({ items, className }: { items: ReactNode[]; className?: string }) {
  return (
    <span className={className ? `facts ${className}` : 'facts'}>
      {items.filter((x) => x != null && x !== false && x !== '').map((x, i) => (
        <span key={i}>{x}</span>
      ))}
    </span>
  )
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

/** The minimap image under a map's overlays. If it can't load, a neutral panel with the map name (never a broken image). */
export function MapBase({ src, name, className = 'base' }: { src?: string; name: string; className?: string }) {
  const [failed, setFailed] = useState('')
  if (!src || failed === src)
    return (
      <span className={`${className} map-missing`} role="img" aria-label={`${name} minimap`}>
        {name}
      </span>
    )
  return <img className={className} src={src} alt={`${name} minimap`} onError={() => setFailed(src)} />
}

/** Minimap with callout labels; overlays (heatmap canvas, dots, rings) go in children. */
export function Minimap({ map, children, callouts = true }: { map: string; children?: ReactNode; callouts?: boolean }) {
  const ref = MAPS[map.toLowerCase()]
  return (
    <div className="minimap">
      {ref && <MapBase src={ref.minimap} name={ref.name} />}
      {children}
      {callouts && ref && <CalloutLabels callouts={ref.callouts} />}
    </div>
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
