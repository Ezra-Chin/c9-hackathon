// Guided tour: dims the page, lights up one real part of the app, and shows a small card next to it
// (chapter, title, a line of text, Back / Next / Skip, a chapter progress bar you can jump with).
// Steps open pages and click things for the coach first; "try it" steps let clicks through inside the lit area.
// Esc skips, arrow keys step, focus stays in the card. A step whose element never shows up is skipped.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { navigate } from '../../lib/state'
import type { Side, Step, TourCtx } from './steps'
import './tour.css'
import '../../components/keyboard.css'

interface Box {
  top: number
  left: number
  width: number
  height: number
}
interface Layout {
  i: number // the step it was measured for
  spot: Box | null // lit area (viewport px), null = no target (centred card)
  pop: { top: number; left: number } | null
}

const PAD = 6 // space around the lit element
const GAP = 14 // between the lit area and the card
const EDGE = 12 // keep the card this far from the window edge
const MIN_CUT = 140 // shortest top part of a too-tall element worth lighting up (and shortest capped modal)
const SHIFT = 32 // a shifted modal's gap to the right edge (.tour-shift in tour.css)
const WAIT_MS = 6000 // how long a step waits for its element (pages load their data first)

interface Props {
  steps: Step[]
  ctx: TourCtx
  /** open (true) or give back (false) the sidebar for steps that point into it */
  onSidebar: (open: boolean) => void
  onClose: () => void
}

export function Tour({ steps, ctx, onSidebar, onClose }: Props) {
  const [i, setI] = useState(0)
  const dir = useRef(1) // which way to skip a missing step
  const [found, setFound] = useState<{ i: number; els: Element[] } | null>(null)
  const [layout, setLayout] = useState<Layout>({ i: -1, spot: null, pop: null })
  const [menu, setMenu] = useState(false) // chapter list open
  const popRef = useRef<HTMLDivElement>(null)
  const startHash = useRef(window.location.hash)
  const step = steps[i]
  const last = i === steps.length - 1
  const measured = found?.i === i && layout.i === i
  const spot = measured ? layout.spot : null
  const pop = measured ? layout.pop : null
  const shown = !!pop // the card shows once it has been placed for this step

  const chapters = useMemo(() => {
    const out: { name: string; first: number; count: number }[] = []
    steps.forEach((s, n) => (out.at(-1)?.name === s.chapter ? out.at(-1)!.count++ : out.push({ name: s.chapter, first: n, count: 1 })))
    return out
  }, [steps])
  const chapter = chapters.find((c) => i >= c.first && i < c.first + c.count)!

  const close = useCallback(() => {
    onSidebar(false)
    onClose() // unmounts the tour: the step's own `after` (close menus/modals) runs in its effect cleanup
    void ctx.cleanup() // delete the demo board
    if (window.location.hash !== startHash.current) navigate(startHash.current || '#/', true)
  }, [onClose, onSidebar, ctx])

  const go = useCallback(
    (to: number) => {
      setMenu(false)
      if (to < 0) return
      if (to >= steps.length) return close()
      dir.current = to >= i ? 1 : -1
      setI(to)
    },
    [i, steps.length, close],
  )

  // open the step's page, do its clicks, then wait for its element
  useEffect(() => {
    let live = true
    const s = steps[i]
    onSidebar(!!s.sidebar)
    ;(async () => {
      await Promise.resolve() // state changes below happen after the effect, not during it
      const hash = s.route ? await Promise.resolve(s.route()).catch(() => null) : null
      if (!live) return
      if (hash && !samePage(window.location.hash, hash)) {
        navigate(hash, true)
        await sleep(250) // let the new page render, so the old one's elements don't match
      }
      if (!live) return
      if (s.before) {
        await sleep(s.sidebar ? 200 : 0) // sidebar opening
        if (!live) return
        await Promise.resolve(s.before()).catch(() => {})
      }
      if (!s.target) return live && setFound({ i, els: [] })
      const t0 = performance.now()
      while (live) {
        const els = resolve(s)
        if (els.length) {
          reveal(els)
          return setFound({ i, els })
        }
        if (performance.now() - t0 > WAIT_MS) {
          // nothing to point at here (e.g. no data for it): move on in the same direction
          const next = i + dir.current
          if (next >= steps.length) return close()
          return setI(Math.max(0, next))
        }
        await sleep(100)
      }
    })()
    return () => {
      live = false
      s.after?.()
    }
  }, [i, steps, onSidebar, close])

  // follow the element every frame: scrolling, resizing, the sidebar sliding open, data loading in
  useEffect(() => {
    if (found?.i !== i) return
    let els = found.els
    const side = step.side ?? 'bottom'
    let raf = 0
    let prev = ''
    const root = document.documentElement
    const tick = () => {
      if (els.length && !els.every((e) => e.isConnected)) els = resolve(step) // re-rendered (or the coach clicked around)
      let spot = els.length ? clipToWindow(union(els)) : null
      const pop = popRef.current
      let pos: { top: number; left: number } | null = null
      if (pop && !spot) pos = centre(pop.offsetWidth, pop.offsetHeight)
      else if (pop && spot) {
        const w = pop.offsetWidth
        const h = pop.offsetHeight
        const modal = els[0]?.closest('.modal-backdrop .modal')?.getBoundingClientRect()
        const vw = window.innerWidth
        pos = place(spot, w, h, side)
        if (!pos && modal) {
          // a modal with no room around it (next frame): slide it right so the card fits on its left; in a window too
          // narrow for that, cap its height too (its list scrolls inside) so the card fits under it
          if (vw - SHIFT - modal.width >= EDGE) root.classList.add('tour-shift')
          if (vw - SHIFT - modal.width - PAD - GAP - w < EDGE) {
            const room = Math.floor(window.innerHeight - EDGE - h - GAP - PAD - modal.top)
            if (room >= MIN_CUT) {
              root.style.setProperty('--tour-modal-h', `${room}px`)
              root.classList.add('tour-squeeze')
            }
          }
          pos = inside(spot, w, h)
        } else if (!pos) {
          // too big for the window: light up its top part and put the card under that
          const cut = window.innerHeight - EDGE - h - GAP - spot.top
          if (cut >= MIN_CUT) {
            spot = { ...spot, height: round(cut) }
            pos = place(spot, w, h, 'bottom')
          }
          pos ??= inside(spot, w, h)
        }
      }
      const key = JSON.stringify([spot, pos])
      if (key !== prev) {
        prev = key
        setLayout({ i, spot, pop: pos })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      root.classList.remove('tour-shift', 'tour-squeeze')
      root.style.removeProperty('--tour-modal-h')
    }
  }, [found, step, i])

  // focus: into the card on each step, back to where it was when the tour closes
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    return () => before?.focus?.()
  }, [])
  useEffect(() => {
    if (shown) popRef.current?.querySelector<HTMLElement>('.tour-next')?.focus({ preventScroll: true })
  }, [shown, i])

  // keys: Esc skips, arrows step, Tab stays inside the card
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inCard = !!popRef.current?.contains(document.activeElement)
      const seg = (document.activeElement as HTMLElement | null)?.closest?.('.tour-bar') ? (document.activeElement as HTMLElement) : null
      if (seg && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        // on the chapter bar the arrows move along the chapters, Enter jumps
        e.preventDefault()
        const segs = [...seg.parentElement!.children] as HTMLElement[]
        segs[Math.min(segs.length - 1, Math.max(0, segs.indexOf(seg) + (e.key === 'ArrowRight' ? 1 : -1)))].focus()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (menu) setMenu(false)
        else close()
      } else if (e.key === 'ArrowRight' && shown && inCard) {
        e.preventDefault()
        go(i + 1)
      } else if (e.key === 'ArrowLeft' && shown && inCard && i > 0) {
        e.preventDefault()
        go(i - 1)
      } else if (e.key === 'Tab' && !step.interactive) {
        const items = [...(popRef.current?.querySelectorAll<HTMLElement>('button, [tabindex="0"]') ?? [])]
        e.preventDefault()
        if (!items.length) return
        const at = items.indexOf(document.activeElement as HTMLElement)
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [close, go, i, shown, menu, step])

  const open = !!spot && !!step.interactive // let clicks through the lit area
  return createPortal(
    <div className="tour">
      {spot ? <Blockers spot={spot} open={open} /> : <div className="tour-block dim full" />}
      {spot && <div className="tour-spot" style={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height }} />}
      <div
        ref={popRef}
        className={step.target ? 'tour-pop' : 'tour-pop centred'}
        role="dialog"
        aria-modal={!open}
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        style={{ top: pop?.top ?? 0, left: pop?.left ?? 0, visibility: shown ? 'visible' : 'hidden' }}
      >
        <div className="tour-head">
          <button className="tour-chapter" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-haspopup="menu" title="Jump to a chapter">
            {chapter.name} <span aria-hidden="true">▾</span>
          </button>
          <span className="tour-count" aria-label={`Step ${i + 1} of ${steps.length}`}>
            {i + 1}/{steps.length}
          </span>
        </div>
        {menu && (
          <div className="tour-menu" role="menu">
            {chapters.map((c) => (
              <button key={c.name} role="menuitem" className={c === chapter ? 'on' : ''} onClick={() => go(c.first)}>
                {c.name}
                <span className="dim">{c.count}</span>
              </button>
            ))}
          </div>
        )}
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-text">
          {step.text}
          {open && <span className="tour-try"> Try it: click inside the highlight.</span>}
        </p>
        <div className="tour-bar" role="group" aria-label="Chapters">
          {chapters.map((c) => (
            <span
              key={c.name}
              style={{ flex: c.count }}
              title={c.name}
              aria-label={c.name}
              aria-current={c === chapter ? 'step' : undefined}
              role="button"
              data-press=""
              tabIndex={c === chapter ? 0 : -1}
              onClick={() => go(c.first)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go(c.first))}
            >
              <i style={{ width: `${Math.max(0, Math.min(1, (i + 1 - c.first) / c.count)) * 100}%` }} />
            </span>
          ))}
        </div>
        <div className="tour-actions">
          {!last && (
            <button className="tour-skip" onClick={close}>
              Skip tour
            </button>
          )}
          <span className="tour-fill" />
          {i > 0 && (
            <button className="tour-back" onClick={() => go(i - 1)}>
              Back
            </button>
          )}
          <button className="primary tour-next" onClick={() => go(i + 1)}>
            {i === 0 ? 'Show me' : last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
      {!shown && <div className="tour-wait">Loading…</div>}
    </div>,
    document.body,
  )
}

/** Four click-blockers around the lit area (plus one over it unless it's a "try it" step). */
function Blockers({ spot, open }: { spot: Box; open: boolean }) {
  const { top, left, width, height } = spot
  return (
    <>
      <div className="tour-block" style={{ top: 0, left: 0, right: 0, height: top }} />
      <div className="tour-block" style={{ top: top + height, left: 0, right: 0, bottom: 0 }} />
      <div className="tour-block" style={{ top, left: 0, width: left, height }} />
      <div className="tour-block" style={{ top, left: left + width, right: 0, height }} />
      {!open && <div className="tour-block" style={{ top, left, width, height }} />}
    </>
  )
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Same page = same path; the query may differ (tabs keep their own filters there). */
const samePage = (a: string, b: string) => a.split('?')[0] === b.split('?')[0]

/** The step's elements that are on screen right now. */
function resolve(s: Step): Element[] {
  if (!s.target) return []
  const all = (typeof s.target === 'string' ? [...document.querySelectorAll(s.target)] : s.target()).filter((e) => e.getBoundingClientRect().width > 0)
  return s.all ? all : all.slice(0, 1)
}

/** Bring the step's elements on screen if they aren't (sidebar items scroll inside the sidebar). */
function reveal(els: Element[]) {
  const el = els[0]
  const rs = els.map((e) => e.getBoundingClientRect())
  const top = Math.min(...rs.map((b) => b.top))
  const bottom = Math.max(...rs.map((b) => b.bottom))
  const r = { top, bottom, height: bottom - top }
  const vh = window.innerHeight
  if (el.closest('.sidebar') || getComputedStyle(el).position === 'fixed' || el.closest('.modal-backdrop')) return
  const head = document.querySelector('.team-top')?.getBoundingClientRect().bottom ?? 0 // sticky team header
  if (r.top >= head + 12 && r.bottom <= vh - 40) return
  // centre it below the sticky header; a tall element shows its top part
  const room = Math.max(head + 24, r.height < vh - head - 200 ? head + (vh - head - r.height) / 2 : 0)
  window.scrollTo({ top: Math.max(0, window.scrollY + r.top - room) })
}

function union(els: Element[]): Box {
  const rs = els.map((e) => e.getBoundingClientRect())
  const top = Math.min(...rs.map((r) => r.top)) - PAD
  const left = Math.min(...rs.map((r) => r.left)) - PAD
  const bottom = Math.max(...rs.map((r) => r.bottom)) + PAD
  const right = Math.max(...rs.map((r) => r.right)) + PAD
  return { top, left, width: right - left, height: bottom - top }
}

/** The lit area never runs past the window (a long table lights up only the part you can see). */
function clipToWindow(b: Box): Box {
  const top = Math.max(4, b.top)
  const left = Math.max(4, b.left)
  const bottom = Math.min(window.innerHeight - 4, b.top + b.height)
  const right = Math.min(window.innerWidth - 4, b.left + b.width)
  return { top: round(top), left: round(left), width: round(Math.max(0, right - left)), height: round(Math.max(0, bottom - top)) }
}

/** Put the card on the preferred side of the lit area if it fits, else another side; null if none fits. */
function place(s: Box, w: number, h: number, pref: Side) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), vw - w - EDGE)
  const clampY = (y: number) => Math.min(Math.max(EDGE, y), vh - h - EDGE)
  const cx = s.left + s.width / 2 - w / 2
  const cy = s.top + s.height / 2 - h / 2
  const tries: Record<Side, () => { top: number; left: number } | null> = {
    bottom: () => (s.top + s.height + GAP + h <= vh - EDGE ? { top: s.top + s.height + GAP, left: clampX(cx) } : null),
    top: () => (s.top - GAP - h >= EDGE ? { top: s.top - GAP - h, left: clampX(cx) } : null),
    right: () => (s.left + s.width + GAP + w <= vw - EDGE ? { top: clampY(cy), left: s.left + s.width + GAP } : null),
    left: () => (s.left - GAP - w >= EDGE ? { top: clampY(cy), left: s.left - GAP - w } : null),
  }
  const order: Side[] = [pref, 'bottom', 'right', 'top', 'left']
  for (const side of order) {
    const p = tries[side]()
    if (p) return { top: round(p.top), left: round(p.left) }
  }
  return null
}

/** Last resort: inside the lit area near its bottom. */
function inside(s: Box, w: number, h: number) {
  const top = Math.min(Math.max(EDGE, s.top + s.height - h - 24), window.innerHeight - h - EDGE)
  const left = Math.min(Math.max(EDGE, s.left + s.width / 2 - w / 2), window.innerWidth - w - EDGE)
  return { top: round(top), left: round(left) }
}

function centre(w: number, h: number) {
  return { top: round(Math.max(EDGE, (window.innerHeight - h) / 2)), left: round(Math.max(EDGE, (window.innerWidth - w) / 2)) }
}

const round = (n: number) => Math.round(n)
