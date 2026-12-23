// The Agent / Utility tool's "every agent" picker: one button showing the current pick, which opens the full
// grid (by role) as a popover over the board, so opening the palette never pushes the map down.
// Keyboard: arrows move between agents (one tab stop), Enter/Space picks, Home/End jump, Esc closes; focus returns to the button.

import { useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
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
  const trigger = useRef<HTMLButtonElement>(null)
  const uid = useId()
  const [cur, setCur] = useState(value) // roving tab stop: the agent that last had focus

  useLayoutEffect(() => {
    if (!open || !box.current || !pop.current) return
    setFlip(box.current.getBoundingClientRect().left + pop.current.offsetWidth > document.documentElement.clientWidth - 16)
  }, [open])

  // close on outside click
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // the one option in the tab order (and focused on open): the last focused one, else the current pick, else the first
  const stop = (generic && cur === '') || agents.includes(cur) ? cur : (generic && !value) || !agents.length ? '' : agents.includes(value) ? value : agents[0]

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const pick = (a: string) => {
    onPick(a)
    close()
  }

  // arrows move by position (rows wrap, roles differ in length): Left/Right step through the list, Up/Down go to the
  // nearest agent in the row above/below
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation() // don't also clear the board's selection
      close()
      return
    }
    // keys inside the grid are for the grid (not the board's tool shortcuts / Enter-to-finish)
    if (pop.current?.contains(e.target as Node)) e.stopPropagation()
    const items = [...(pop.current?.querySelectorAll<HTMLButtonElement>('[data-agent-opt]') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    let next: HTMLButtonElement | undefined
    if (e.key === 'ArrowRight') next = items[Math.min(i + 1, items.length - 1)]
    else if (e.key === 'ArrowLeft') next = items[Math.max(i - 1, 0)]
    else if (e.key === 'Home') next = items[0]
    else if (e.key === 'End') next = items[items.length - 1]
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown'
      const r = items[i].getBoundingClientRect()
      const cx = r.left + r.width / 2
      const rows = items.map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r: q }) => (down ? q.top >= r.bottom - 2 : q.bottom <= r.top + 2))
      if (rows.length) {
        const rowTop = down ? Math.min(...rows.map((x) => x.r.top)) : Math.max(...rows.map((x) => x.r.top))
        const row = rows.filter((x) => Math.abs(x.r.top - rowTop) < 4)
        next = row.reduce((a, x) => (Math.abs(x.r.left + x.r.width / 2 - cx) < Math.abs(a.r.left + a.r.width / 2 - cx) ? x : a)).b
      }
    } else return
    e.preventDefault()
    next?.focus()
  }
  // agents come sorted by role: one row per role
  const roles = [...new Set(agents.map((a) => AGENTS[a]?.role ?? 'Other'))]

  return (
    <div
      className="pb-agent-menu"
      ref={box}
      onKeyDown={onKey}
      // tabbing out of the grid closes it (it sits over the board)
      onBlur={(e) => open && !box.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget && setOpen(false)}
    >
      <button
        ref={trigger}
        type="button"
        className={open ? 'pb-agent-btn open' : 'pb-agent-btn'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setCur(value)
          setOpen((o) => !o)
        }}
      >
        {value ? <AgentIcon agent={value} size={22} /> : null}
        <span>{value ? agentName(value) : 'Generic'}</span>
        <span className="pb-agent-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div ref={pop} className={flip ? 'pb-agent-pop flip' : 'pb-agent-pop'} role="dialog" aria-label="Every agent">
          {generic && (
            <button
              type="button"
              data-agent-opt
              className={value ? 'pb-generic' : 'pb-generic on'}
              aria-pressed={!value}
              tabIndex={stop === '' ? 0 : -1}
              autoFocus={stop === ''}
              onFocus={() => setCur('')}
              onClick={() => pick('')}
              title="Generic markers (smoke, flash, molly…) without an agent"
            >
              Generic
            </button>
          )}
          {roles.map((role) => (
            <div key={role} className="pb-agent-role" role="group" aria-labelledby={`${uid}-${role}`}>
              <div className="filter-label" id={`${uid}-${role}`}>
                {role}s
              </div>
              <div className="pb-palette">
                {agents
                  .filter((a) => (AGENTS[a]?.role ?? 'Other') === role)
                  .map((a) => (
                    <button
                      key={a}
                      type="button"
                      data-agent-opt
                      className={value === a ? 'pb-agent on' : 'pb-agent'}
                      aria-label={agentName(a)}
                      aria-pressed={value === a}
                      tabIndex={stop === a ? 0 : -1}
                      onFocus={() => setCur(a)}
                      onClick={() => pick(a)}
                      title={agentName(a)}
                      autoFocus={stop === a}
                    >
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
