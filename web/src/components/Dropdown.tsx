// Recon's dropdown (instead of the browser's own select element): a button showing the current choice, and a dark
// list under it. Options can have an icon and a muted subtitle, and can be grouped under small headings.
// Keyboard: arrows / Home / End move, Enter or Space picks, Escape or Tab closes, a letter jumps to the next
// option starting with it. The list is drawn in document.body (fixed position) only when an ancestor would
// clip it (overflow hidden / auto / scroll); otherwise it sits right under the button.

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface DropdownOption<T extends string = string> {
  value: T
  label: string
  /** muted text after the label, e.g. "3 maps (sarie)" */
  sub?: string
  icon?: ReactNode
  /** heading the option is listed under (options of a group must be next to each other) */
  group?: string
}

interface Props<T extends string> {
  value: T
  options: DropdownOption<T>[]
  onChange: (value: T) => void
  'aria-label'?: string
  title?: string
  size?: 'md' | 'sm'
  className?: string
}

/** Does an ancestor clip overflowing content (so the list has to be drawn in document.body)? */
function clipped(el: HTMLElement | null): boolean {
  for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (/(hidden|auto|scroll|clip)/.test(s.overflow + s.overflowX + s.overflowY)) return true
  }
  return false
}

export function Dropdown<T extends string>({ value, options, onChange, title, size = 'md', className, ...rest }: Props<T>) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [fixed, setFixed] = useState<CSSProperties | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  const current = options.find((o) => o.value === value)
  const selectedIdx = Math.max(0, options.findIndex((o) => o.value === value))

  const close = () => setOpen(false)
  const show = () => {
    setActive(selectedIdx)
    setOpen(true)
  }
  const pick = (i: number) => {
    const o = options[i]
    if (o && o.value !== value) onChange(o.value)
    close()
    btn.current?.focus()
  }

  // close on a mousedown outside the button and the list (the list may live in document.body)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !menu.current?.contains(t)) close()
    }
    // Escape closes the list only (not the modal or board it sits in), wherever the focus is
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onEsc, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onEsc, true)
    }
  }, [open])

  // inside something that clips: draw the list in document.body, under (or above) the button, and follow it
  useLayoutEffect(() => {
    if (!open || !clipped(box.current)) {
      setFixed(null)
      return
    }
    const place = () => {
      const r = btn.current!.getBoundingClientRect()
      const below = window.innerHeight - r.bottom
      const up = below < 260 && r.top > below
      setFixed({
        position: 'fixed',
        left: r.left,
        minWidth: r.width,
        ...(up ? { bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(360, r.top - 16) } : { top: r.bottom + 6, maxHeight: Math.min(360, below - 16) }),
      })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  // a list that would run off the right edge of the window opens to the left instead (and upwards when
  // there's no room under the button)
  useLayoutEffect(() => {
    const m = menu.current
    if (!open || !m) return
    const r = m.getBoundingClientRect()
    if (r.right > window.innerWidth - 8) {
      if (fixed) m.style.left = `${Math.max(8, window.innerWidth - 8 - r.width)}px`
      else m.style.cssText += ';left:auto;right:0'
    }
    // not enough room below the button but enough above it: open upwards
    const b = btn.current!.getBoundingClientRect()
    if (!fixed && r.bottom > window.innerHeight - 8 && b.top - r.height - 14 > 0) m.style.cssText += ';top:auto;bottom:calc(100% + 6px)'
  }, [open, fixed])

  // keep the highlighted option in view
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const onKey = (e: KeyboardEvent) => {
    const last = options.length - 1
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault()
        show()
      }
      return
    }
    const move = (i: number) => {
      e.preventDefault()
      setActive(Math.max(0, Math.min(last, i)))
    }
    if (e.key === 'ArrowDown') move(active + 1)
    else if (e.key === 'ArrowUp') move(active - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(last)
    else if (e.key === 'PageDown') move(active + 8)
    else if (e.key === 'PageUp') move(active - 8)
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      pick(active)
    } else if (e.key === 'Tab') close()
    else if (e.key.length === 1 && /\S/.test(e.key)) {
      // type-ahead: next option whose label starts with the letter
      const k = e.key.toLowerCase()
      for (let step = 1; step <= options.length; step++) {
        const i = (active + step) % options.length
        if (options[i].label.toLowerCase().startsWith(k)) return move(i)
      }
    }
  }

  const items: ReactNode[] = []
  {
    const out = items
    let group: string | undefined
    options.forEach((o, i) => {
      if (o.group && o.group !== group) out.push(<div key={`g-${o.group}`} className="dd-group" role="presentation">{o.group}</div>)
      group = o.group
      const sel = o.value === value
      out.push(
        <div
          key={o.value}
          id={`${id}-${i}`}
          data-i={i}
          role="option"
          aria-selected={sel}
          className={`dd-option${sel ? ' on' : ''}${i === active ? ' active' : ''}`}
          onMouseMove={() => i !== active && setActive(i)}
          onMouseDown={(e) => e.preventDefault()} /* keep focus on the button */
          onClick={() => pick(i)}
        >
          {o.icon && <span className="dd-icon">{o.icon}</span>}
          <span className="dd-text">
            {o.label}
            {o.sub && <span className="dd-sub"> {o.sub}</span>}
          </span>
          {sel && <span className="dd-check" aria-hidden>✓</span>}
        </div>,
      )
    })
  }

  const list = open && (
    <div ref={menu} id={`${id}-list`} className={`dd-menu dd-${size}${fixed ? ' dd-fixed' : ''}`} role="listbox" aria-label={rest['aria-label']} style={fixed ?? undefined}>
      {items}
    </div>
  )

  return (
    <div className={`dd dd-${size}${className ? ` ${className}` : ''}`} ref={box}>
      <button
        ref={btn}
        type="button"
        className={open ? 'dd-btn open' : 'dd-btn'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        aria-label={rest['aria-label']}
        title={title}
        onClick={() => (open ? close() : show())}
        onKeyDown={onKey}
      >
        {current?.icon && <span className="dd-icon">{current.icon}</span>}
        <span className="dd-text">
          {current?.label ?? ''}
          {current?.sub && <span className="dd-sub"> {current.sub}</span>}
        </span>
        <span className="dd-caret" aria-hidden>
          ▾
        </span>
      </button>
      {fixed ? createPortal(list, document.body) : list}
    </div>
  )
}
