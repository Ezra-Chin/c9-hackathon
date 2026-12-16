// The team page's patch filter, shared with every tab (TeamPage provides it).

import { createContext, useContext } from 'react'
import type { PatchInfo, PatchSel } from './patch'

export interface PatchFilter {
  /** null = all patches */
  sel: PatchSel
  available: PatchInfo[]
  /** 'All patches' | '12.x' | '12.07, 12.08' | '3 patches' */
  label: string
  /** '' with no filter, else e.g. '12.x only' (for sample-size text) */
  note: string
}

export const PatchCtx = createContext<PatchFilter>({ sel: null, available: [], label: 'All patches', note: '' })
export const usePatch = () => useContext(PatchCtx)
