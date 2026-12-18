// Sidebar collapsed/expanded state (components/Sidebar.tsx), remembered across reloads in localStorage.

import { useState } from 'react'

const COLLAPSE_KEY = 'recon.sidebarCollapsed'

/** Collapsed/expanded state of the sidebar, remembered across reloads. */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1')
      } catch {
        /* private mode: just don't remember */
      }
      return !c
    })
  return { collapsed, toggle }
}
