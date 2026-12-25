// The selected shape's controls under the map: team, agent / ability, size, angle, colour, text, delete.

import { useEffect, useRef } from 'react'
import { Dropdown } from '../../components/Dropdown'
import { AgentIcon } from '../../components/ui'
import { AGENTS, agentName } from '../../lib/data'
import { hasAngle, isBar, isPoint, isWhole, kitOf, mapScale, metres, sizeFor } from './abilities'
import { withAbility, withAgent } from './itemEdits'
import { AbilityPick, Swatches, TeamToggle } from './Pickers'
import { UTIL, UTIL_KINDS, itemLabel } from './shapes'
import type { Item, UtilKind, UtilityItem } from './types'

/** The size of a utility marker in metres at this map's scale, with a way back to the ability's real size.
 *  No-area abilities (dashes, flashes, guns) and whole-map walls have no size to change. */
function SizeSlider({
  item,
  map,
  live,
  onChange,
}: {
  item: UtilityItem
  map: string
  live: Record<string, () => void>
  onChange: (radius: number, record: boolean) => void
}) {
  if (isPoint(item.ability) || isWhole(item.ability)) return null
  const k = mapScale(map)
  const bar = isBar(item) // walls / strips show their full length
  const toRadius = (m: number) => (bar ? m / 2 : m) * k
  const real = sizeFor(item.ability, item.util, map).radius
  const now = metres(item, map)
  const realM = metres({ ...item, radius: real }, map)
  const max = Math.ceil(Math.max(realM, now, 10))
  const fmt = (m: number) => (m >= 10 ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, ''))
  return (
    <label className="pb-range" title={`${bar ? 'Length' : 'Radius'} in metres, at this map's scale${item.ability ? ` (real size ${fmt(realM)} m)` : ''}`}>
      {bar ? 'length' : 'radius'}
      <input type="range" min={0.5} max={max} step={0.05} value={now} {...live} onChange={(e) => onChange(toRadius(Number(e.target.value)), false)} />
      <span className="pb-size-m">{fmt(now)} m</span>
      {item.ability && Math.abs(item.radius - real) > 1e-6 && (
        <button type="button" className="pb-size-reset" onClick={() => onChange(real, true)} title="Back to the ability's real size">
          reset
        </button>
      )}
    </label>
  )
}

/** Change the selected shape: team, kind, size, colour, text. Text / sliders are one undo step per edit. */
export function Inspector({
  item,
  map,
  focus,
  patch,
  checkpoint,
  dropEmpty,
  onDelete,
}: {
  item: Item
  map: string
  focus: number
  patch: (id: string, p: Partial<Item>, record?: boolean) => void
  checkpoint: () => void
  dropEmpty: () => void
  onDelete: () => void
}) {
  const textRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus && item.kind === 'text') {
      textRef.current?.focus()
      textRef.current?.select()
    }
    // only when a text was just placed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])
  // a gesture (typing, sliding) = one undo step: checkpoint on focus, live changes without new steps
  const live = { onFocus: checkpoint, onPointerDown: checkpoint, onBlur: dropEmpty, onPointerUp: dropEmpty }
  const p = (x: Partial<Item>, record = true) => patch(item.id, x, record)
  return (
    <div className="pb-inspector">
      <span className="pb-sel-label">
        {item.kind === 'agent' && <AgentIcon agent={item.agent} size={22} />}
        {item.kind === 'utility' && item.agent && <AgentIcon agent={item.agent} size={22} />}
        {itemLabel(item)}
      </span>
      {(item.kind === 'agent' || item.kind === 'utility') && <TeamToggle value={item.team} onChange={(t) => p({ team: t })} />}
      {item.kind === 'utility' && (
        <>
          <Dropdown
            size="sm"
            aria-label="Agent"
            title="Whose ability (Generic = a plain marker)"
            value={item.agent ?? ''}
            onChange={(v) => p(withAgent(item, v, map))}
            options={[
              { value: '', label: 'Generic' },
              ...Object.keys(AGENTS)
                .sort((a, b) => agentName(a).localeCompare(agentName(b)))
                .map((a) => ({ value: a, label: agentName(a), icon: <AgentIcon agent={a} size={22} /> })),
            ]}
          />
          {item.agent && kitOf(item.agent).length > 0 ? (
            <AbilityPick agent={item.agent} value={item.ability ?? ''} onPick={(id) => p(withAbility(item, item.agent!, id, map))} />
          ) : (
            <Dropdown<UtilKind>
              size="sm"
              aria-label="Utility type"
              value={item.util}
              onChange={(v) => {
                const size = sizeFor(undefined, v, map)
                p({ util: v, ...size, angle: hasAngle({ util: v, ...size }) ? (item.angle ?? 0) : undefined })
              }}
              options={UTIL_KINDS.map((k) => ({ value: k, label: UTIL[k].label }))}
            />
          )}
          <SizeSlider item={item} map={map} live={live} onChange={(radius, record) => p({ radius }, record)} />
          {hasAngle(item) && (
            <label className="pb-range">
              angle
              <input type="range" min={item.arc != null ? -180 : -90} max={item.arc != null ? 180 : 90} step={5} value={item.angle ?? 0} {...live} onChange={(e) => p({ angle: Number(e.target.value) }, false)} />
            </label>
          )}
        </>
      )}
      {(item.kind === 'arrow' || item.kind === 'zone' || item.kind === 'text') && (
        <Swatches value={item.kind === 'text' ? (item.colour ?? '#e6edf3') : item.colour} onChange={(c) => p({ colour: c })} />
      )}
      {item.kind === 'arrow' && (
        <label className="pb-check">
          <input type="checkbox" checked={item.dashed} onChange={() => p({ dashed: !item.dashed })} />
          dashed
        </label>
      )}
      {item.kind === 'text' && (
        <input ref={textRef} className="pb-text-input" aria-label="Text" value={item.text} maxLength={80} {...live} onChange={(e) => p({ text: e.target.value }, false)} />
      )}
      {item.kind === 'zone' && (
        <input className="pb-text-input" aria-label="Label" placeholder="label (optional)" value={item.label ?? ''} maxLength={40} {...live} onChange={(e) => p({ label: e.target.value }, false)} />
      )}
      <button className="pb-del" onClick={onDelete} title="Delete (Del)">
        Delete
      </button>
    </div>
  )
}
