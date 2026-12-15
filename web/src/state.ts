// App-wide state that isn't data: the coach's team list (saved in the browser) and the URL route.

import { useCallback, useEffect, useState } from 'react'
import { TEAMS } from './data'

// ---------------------------------------------------------------- "My teams" (localStorage)

const STORAGE_KEY = 'recon.myTeams'
export const DEFAULT_TEAMS = ['79', '3429'] // Cloud9 and Cloud9 GC

function readStoredTeams(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const ids = raw ? (JSON.parse(raw) as string[]) : DEFAULT_TEAMS
    return ids.filter((id) => TEAMS.some((t) => t.id === id)) // drop teams no longer in the data
  } catch {
    return DEFAULT_TEAMS
  }
}

/** The coach's list of teams, persisted in localStorage so it survives a reload. */
export function useMyTeams() {
  const [ids, setIds] = useState<string[]>(readStoredTeams)
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(ids)), [ids])
  const add = useCallback((id: string) => setIds((cur) => (cur.includes(id) ? cur : [...cur, id])), [])
  const remove = useCallback((id: string) => setIds((cur) => cur.filter((x) => x !== id)), [])
  return { ids, add, remove }
}

// ---------------------------------------------------------------- route: #/team/{id}/{tab}

export type Tab = 'overview' | 'utility' | 'matches' | 'operator'
export const TABS: { id: Tab; label: string; soon?: boolean }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'utility', label: 'Utility' },
  { id: 'matches', label: 'Match Viewer' },
  { id: 'operator', label: 'Operator', soon: true },
]

export interface Route {
  teamId: string | null
  tab: Tab
}

function parseHash(): Route {
  const [, kind, id, tab] = window.location.hash.replace(/^#/, '').split('/')
  const validTab = TABS.some((t) => t.id === tab) ? (tab as Tab) : 'overview'
  return kind === 'team' && id ? { teamId: id, tab: validTab } : { teamId: null, tab: 'overview' }
}

/** Tiny hash router: the URL says which team + tab is open, so reload / share keeps the page. */
export function useRoute() {
  const [route, setRoute] = useState<Route>(parseHash)
  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((teamId: string | null, tab: Tab = 'overview') => {
    window.location.hash = teamId ? `/team/${teamId}/${tab}` : '/'
  }, [])
  return { route, go }
}
