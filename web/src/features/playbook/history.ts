// Undo / redo for the board drawing: a stack of snapshots of the items list (boards are small, so whole copies are fine).

import { useCallback, useState } from 'react'

const LIMIT = 100 // undo steps kept

interface H<T> {
  past: T[]
  present: T
  future: T[]
}

export function useHistory<T>(initial: T) {
  const [h, setH] = useState<H<T>>({ past: [], present: initial, future: [] })

  /** Change the present. record=false changes it without a new undo step (used while dragging, after checkpoint()). */
  const set = useCallback((next: (cur: T) => T, record = true) => {
    setH((s) => {
      const value = next(s.present)
      if (value === s.present) return s
      return record ? { past: [...s.past.slice(-LIMIT + 1), s.present], present: value, future: [] } : { ...s, present: value }
    })
  }, [])

  /** Remember the present as an undo step before a gesture (a drag) that then changes it with record=false. */
  const checkpoint = useCallback(() => setH((s) => ({ past: [...s.past.slice(-LIMIT + 1), s.present], present: s.present, future: [] })), [])

  /** Drop the last checkpoint if the gesture changed nothing (a click without moving). */
  const dropEmptyCheckpoint = useCallback(() => setH((s) => (s.past.length && s.past[s.past.length - 1] === s.present ? { ...s, past: s.past.slice(0, -1) } : s)), [])

  const undo = useCallback(() => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s)), [])
  const redo = useCallback(() => setH((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s)), [])

  return { value: h.present, set, checkpoint, dropEmptyCheckpoint, undo, redo, canUndo: h.past.length > 0, canRedo: h.future.length > 0 }
}
