// Autosave for the board editor: the whole board (fields + drawing) is PUT a moment after the last change, retried
// on its own after an error, and flushed when the board is left or the page closed.

import { useCallback, useEffect, useRef, useState } from 'react'
import { updateBoard } from './api'
import type { Board } from './types'

const AUTOSAVE_MS = 700
const RETRY_MS = 4000

export type SaveState = { kind: 'saved'; at: Date | null } | { kind: 'pending' } | { kind: 'saving' } | { kind: 'error'; message: string }

/** `body` = the board as JSON (what gets sent); `onSaved` gets the board the API answered with. */
export function useAutosave(boardId: string, body: string, onSaved: (b: Board) => void) {
  // the parent's callback, through a ref: the save functions below stay the same for the board's lifetime
  const savedCb = useRef(onSaved)
  useEffect(() => {
    savedCb.current = onSaved
  }, [onSaved])

  const [save, setSave] = useState<SaveState>({ kind: 'saved', at: null })
  const savedBody = useRef(body)
  const latest = useRef(body)
  const inFlight = useRef(false)
  const retry = useRef<() => void>(() => {}) // flush() again later (a ref: flush can't name itself)
  useEffect(() => {
    latest.current = body
  }, [body])

  const flush = useCallback(async () => {
    if (inFlight.current || latest.current === savedBody.current) return
    inFlight.current = true
    const sending = latest.current
    setSave({ kind: 'saving' })
    try {
      const b = await updateBoard(boardId, JSON.parse(sending))
      savedBody.current = sending
      savedCb.current(b)
      setSave(latest.current === sending ? { kind: 'saved', at: new Date() } : { kind: 'pending' })
    } catch (e) {
      setSave({ kind: 'error', message: (e as Error).message })
      setTimeout(() => retry.current(), RETRY_MS) // e.g. DataGrip let go of the file: try again on its own
    } finally {
      inFlight.current = false
    }
    if (latest.current !== savedBody.current) setTimeout(() => retry.current(), AUTOSAVE_MS)
  }, [boardId])
  useEffect(() => {
    retry.current = () => void flush()
  }, [flush])

  useEffect(() => {
    if (body === savedBody.current) return
    setSave((s) => (s.kind === 'error' ? s : { kind: 'pending' }))
    const t = setTimeout(() => void flush(), AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [body, flush])

  // leaving the board (another board, another tab) or closing the page: save what's left
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (latest.current !== savedBody.current) {
        void flush()
        e.preventDefault()
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      if (latest.current !== savedBody.current && !inFlight.current) void updateBoard(boardId, JSON.parse(latest.current)).then(savedCb.current, () => {})
    }
  }, [boardId, flush])

  return { save, flush }
}
