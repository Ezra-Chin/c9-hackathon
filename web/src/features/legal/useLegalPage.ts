// Which legal page the URL asks for: #/legal/terms or #/legal/privacy (null = a normal team page). Kept outside the
// team router (lib/state.ts) on purpose: these pages belong to no team.

import { useEffect, useState } from 'react'

export type LegalDoc = 'terms' | 'privacy'

/** Read straight from the URL: the team router's own hashchange listener can re-render (and redirect) before this
 *  hook's state catches up, so App checks this too. */
export const docFromHash = (): LegalDoc | null => {
  const m = window.location.hash.match(/^#\/legal\/(terms|privacy)\b/)
  return m ? (m[1] as LegalDoc) : null
}

/** The legal page the URL asks for (null = a normal team page). */
export function useLegalPage(): LegalDoc | null {
  const [doc, setDoc] = useState(docFromHash)
  useEffect(() => {
    const on = () => setDoc(docFromHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  useEffect(() => {
    if (doc) window.scrollTo(0, 0)
  }, [doc])
  return doc
}

