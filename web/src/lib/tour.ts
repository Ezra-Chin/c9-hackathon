// First-launch tour (features/tour): shown once, then only when the coach asks for it again (sidebar "Tour").

import { useCallback, useState } from 'react'

const DONE_KEY = 'recon.tourDone'

function seen() {
  try {
    return localStorage.getItem(DONE_KEY) === '1'
  } catch {
    return true // no storage (private mode): don't nag on every load
  }
}

/** Is the tour open? Opens by itself the first time; finishing or skipping it remembers that. */
export function useTour() {
  const [active, setActive] = useState(() => !seen())
  const start = useCallback(() => setActive(true), [])
  const close = useCallback(() => {
    try {
      localStorage.setItem(DONE_KEY, '1')
    } catch {
      /* private mode: fine */
    }
    setActive(false)
  }, [])
  return { active, start, close }
}
