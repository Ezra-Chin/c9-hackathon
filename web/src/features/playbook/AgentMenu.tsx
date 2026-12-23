// The Agent / Utility tool's "every agent" picker: one button showing the current pick, which opens the full
// grid (by role) as a popover over the board, so opening the palette never pushes the map down.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AGENTS, agentName } from '../../lib/data'
import { AgentIcon } from '../../components/ui'

interface Props {
  agents: string[]
  /** '' = a generic marker (only offered when `generic` is set) */
  value: string
  onPick: (agent: string) => void
  generic?: boolean
}

export function AgentMenu({ agents, value, onPick, generic = false }: Props) {
  const [open, setOpen] = useState(false)
  const [flip, setFlip] = useState(false) // open toward the left when the grid would run past the window's edge
  const box = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open || !box.current || !pop.current) return
    setFlip(box.current.getBoundingClientRect().left + pop.current.offsetWidth > document.documentElement.clientWidth - 16)
  }, [open])

  // close on outside click / Escape
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pick = (a: string) => {
    onPick(a)
    setOpen(false)
  }
  // agents come sorted by role: one row per role
  const roles = [...new Set(agents.map((a) => AGENTS[a]?.role ?? 'Other'))]

  return (
    <div className="pb-agent-menu" ref={box}>
      <button type="button" className={open ? 'pb-agent-btn open' : 'pb-agent-btn'} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {value ? <AgentIcon agent={value} size={22} /> : null}
        <span>{value ? agentName(value) : 'Generic'}</span>
        <span className="pb-agent-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div ref={pop} className={flip ? 'pb-agent-pop flip' : 'pb-agent-pop'} role="dialog" aria-label="Every agent">
          {generic && (
            <button type="button" className={value ? 'pb-generic' : 'pb-generic on'} onClick={() => pick('')} title="Generic markers (smoke, flash, molly…) without an agent">
              Generic
            </button>
          )}
          {roles.map((role) => (
            <div key={role} className="pb-agent-role">
              <div className="filter-label">{role}s</div>
              <div className="pb-palette">
                {agents
                  .filter((a) => (AGENTS[a]?.role ?? 'Other') === role)
                  .map((a) => (
                    <button key={a} type="button" className={value === a ? 'pb-agent on' : 'pb-agent'} onClick={() => pick(a)} title={agentName(a)} autoFocus={value === a}>
                      <AgentIcon agent={a} size={28} />
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
