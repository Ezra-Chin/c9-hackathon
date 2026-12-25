// One popup for the whole app (Add team, Upload match, + Playbook): dark backdrop, card, title + close button.
// Esc and a backdrop click close it, Tab / Shift+Tab stay inside, the first field gets focus on open and focus goes
// back to where it was on close. Portalled to <body>: the sidebar is sticky (its own stacking layer), so a modal
// rendered inside it would sit under the page.

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Elements Tab can land on inside `root`, in order (hidden ones skipped). */
function focusables(root: HTMLElement | null): HTMLElement[] {
  return [...(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((e) => e.getClientRects().length > 0)
}

interface Props {
  title: ReactNode
  onClose: () => void
  /** false while something is running (closing is blocked: Esc, backdrop, ×) */
  closable?: boolean
  /** extra class on the card (e.g. upload-modal) */
  className?: string
  children: ReactNode
}

export function Modal({ title, onClose, closable = true, className = '', children }: Props) {
  const titleId = useId()
  const card = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  const canClose = useRef(closable)
  useEffect(() => {
    close.current = onClose
    canClose.current = closable
  })

  // focus the first field (else the first control after the × button), give it back on close
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const root = card.current
    const items = focusables(root)
    ;(items.find((e) => e.matches('input, select, textarea')) ?? items[1] ?? items[0])?.focus()
    return () => {
      // only if focus is still ours to give (the tour moves it to its own card)
      const now = document.activeElement
      if (!now || now === document.body || root?.contains(now)) before?.focus?.()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return // the tour handles its own keys first
      if (e.key === 'Escape') {
        if (canClose.current) close.current()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const items = focusables(card.current)
        if (!items.length) return
        const at = items.indexOf(document.activeElement as HTMLElement)
        const n = items.length
        items[at < 0 ? (e.shiftKey ? n - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + n) % n].focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return createPortal(
    <div className="modal-backdrop" onClick={() => closable && onClose()}>
      <div ref={card} className={`modal card ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn" onClick={onClose} disabled={!closable} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}
