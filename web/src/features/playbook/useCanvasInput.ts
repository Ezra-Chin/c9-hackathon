// The board editor's input: pointer on the map (select / drag / handles, place, draw, erase) and the keyboard shortcuts.

import { useEffect, useRef, type Dispatch, type PointerEvent as RPointerEvent, type RefObject, type SetStateAction } from 'react'
import { abilityRef, footprintOf, hasAngle, kitOf, sizeFor } from './abilities'
import type { Handle } from './Drawing'
import type { useHistory } from './history'
import { clamp, handled, newId, withoutEmpty } from './itemEdits'
import { moved } from './shapes'
import { TOOLS, isTyping, type Tool } from './tools'
import type { Item, Team, UtilKind, XY } from './types'

export interface CanvasInput {
  svgRef: RefObject<SVGSVGElement | null>
  history: ReturnType<typeof useHistory<Item[]>>
  items: Item[]
  tool: Tool
  setTool: (t: Tool) => void
  pickTool: (t: Tool) => void
  map: string
  agent: string
  side: Team
  util: UtilKind
  uAgent: string
  ability: string
  selected: string | null
  setSelected: Dispatch<SetStateAction<string | null>>
  draft: XY[] | null
  setDraft: Dispatch<SetStateAction<XY[] | null>>
  setCursor: (p: XY | null) => void
  setFocusText: Dispatch<SetStateAction<number>>
  add: (it: Item) => void
  remove: (id: string) => void
  finishDraft: () => void
}

export function useCanvasInput({ svgRef, history, items, tool, setTool, pickTool, map, agent, side, util, uAgent, ability, selected, setSelected, draft, setDraft, setCursor, setFocusText, add, remove, finishDraft }: CanvasInput) {
  const drag = useRef<{ id: string; start: XY; orig: Item; moved: boolean; handle?: Handle } | null>(null)
  const erasing = useRef(false)

  // ---- pointer on the map
  const toXY = (e: { clientX: number; clientY: number }): XY => {
    const r = svgRef.current!.getBoundingClientRect()
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)]
  }
  const idAt = (el: Element | null) => el?.closest?.('[data-id]')?.getAttribute('data-id') ?? null

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const p = toXY(e)
    const id = idAt(e.target as Element)
    switch (tool) {
      case 'select': {
        setSelected(id)
        const it = id ? items.find((x) => x.id === id) : undefined
        if (it) {
          history.checkpoint()
          // a handle of the selected utility marker: resize or rotate it instead of moving it
          const handle = (e.target as Element).closest?.('[data-handle]')?.getAttribute('data-handle') as Handle | undefined
          drag.current = { id: it.id, start: p, orig: it, moved: false, handle }
          svgRef.current!.setPointerCapture(e.pointerId)
        }
        break
      }
      case 'agent':
        if (agent) add({ id: newId(), kind: 'agent', x: p[0], y: p[1], agent, team: side })
        break
      case 'utility': {
        const ab = uAgent ? (abilityRef(uAgent, ability) ?? kitOf(uAgent)[0]) : undefined
        const kind = ab ? footprintOf(ab.id) : util
        const size = sizeFor(ab?.id, kind, map)
        add({
          id: newId(), kind: 'utility', x: p[0], y: p[1], util: kind, team: side,
          ...withoutEmpty(size),
          ...(hasAngle({ util: kind, ability: ab?.id, ...size }) ? { angle: 0 } : {}),
          ...(ab ? { agent: uAgent, ability: ab.id } : {}),
        })
        // one ability per click: back to the pointer so it can be moved / turned / resized straight away
        setTool('select')
        break
      }
      case 'text':
        add({ id: newId(), kind: 'text', x: p[0], y: p[1], text: 'Text', colour: '#e6edf3' })
        setTool('select')
        setFocusText((n) => n + 1)
        break
      case 'arrow':
      case 'zone':
        setDraft((d) => [...(d ?? []), p])
        break
      case 'eraser':
        if (id) remove(id)
        erasing.current = true
        svgRef.current!.setPointerCapture(e.pointerId)
        break
    }
  }
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const p = toXY(e)
    if (draft) setCursor(p)
    const d = drag.current
    if (d) {
      const dx = p[0] - d.start[0]
      const dy = p[1] - d.start[1]
      if (!d.moved && Math.hypot(dx, dy) < 0.003) return
      d.moved = true
      const next = d.handle && d.orig.kind === 'utility' ? handled(d.orig, d.handle, d.start, p, e.shiftKey) : moved(d.orig, dx, dy)
      history.set((cur) => cur.map((it) => (it.id === d.id ? next : it)), false)
    }
    if (erasing.current && e.buttons & 1) {
      const id = idAt(document.elementFromPoint(e.clientX, e.clientY))
      if (id) remove(id)
    }
  }
  const onPointerUp = () => {
    if (drag.current && !drag.current.moved) history.dropEmptyCheckpoint()
    drag.current = null
    erasing.current = false
  }

  // ---- keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = isTyping(e.target)
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape') {
        if (typing) (e.target as HTMLElement).blur()
        else if (draft) setDraft(null)
        else setSelected(null)
        return
      }
      if (typing) return
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) history.redo()
        else history.undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        history.redo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault()
        remove(selected)
      } else if (e.key === 'Enter' && draft) {
        finishDraft()
      } else if (!mod && !e.altKey) {
        const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase())
        if (t) pickTool(t.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return { onPointerDown, onPointerMove, onPointerUp }
}
