// App-wide state that isn't data: the coach's team list (saved in the browser) and the URL route.

import { useCallback, useEffect, useState } from 'react'
import { TEAMS } from './data'

// ---------------------------------------------------------------- "My teams" (localStorage)

const STORAGE_KEY = 'recon.myTeams'
const DEFAULT_TEAMS = ['79', '3429'] // Cloud9 and Cloud9 GC

function readStoredTeams(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const ids = raw ? (JSON.parse(raw) as string[]) : DEFAULT_TEAMS
    return ids.filter((id) => TEAMS.some((t) => t.id === id)) // drop teams no longer in the data
  } catch {
    return DEFAULT_TEAMS
  }
}

/** Add a team to the coach's list from outside the app shell (the upload report's team links). */
export function addStoredTeam(id: string) {
  const ids = readStoredTeams()
  if (!ids.includes(id)) localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids, id]))
  window.dispatchEvent(new Event(MY_TEAMS_EVENT))
}
const MY_TEAMS_EVENT = 'recon-my-teams'

/** The coach's list of teams, persisted in localStorage so it survives a reload. */
export function useMyTeams() {
  const [ids, setIds] = useState<string[]>(readStoredTeams)
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(ids)), [ids])
  useEffect(() => {
    const onAdd = () => setIds(readStoredTeams())
    window.addEventListener(MY_TEAMS_EVENT, onAdd)
    return () => window.removeEventListener(MY_TEAMS_EVENT, onAdd)
  }, [])
  const add = useCallback((id: string) => setIds((cur) => (cur.includes(id) ? cur : [...cur, id])), [])
  const remove = useCallback((id: string) => setIds((cur) => cur.filter((x) => x !== id)), [])
  return { ids, add, remove }
}

// ---------------------------------------------------------------- route
//
//   #/team/{id}/{tab}/{...path}?{query}
//   #/team/3429/matches                          match history
//   #/team/3429/matches/2972936/2?r=7            match page, game 2, round 7 in the viewer
//   #/team/3429/matches/2972936/2/utility        all utility in that game
//   #/team/3429/maps/haven                       one map
//   #/team/3429/players/15253                    one player
//   #/team/3429/utility?map=haven&agent=cypher   utility tab, prefiltered
//   #/team/3429/weapons?gun=odin&map=lotus       weapons tab, Odin (no gun = Operator)
//   #/team/3429/operator                         old link: opens (and rewrites to) .../weapons
//   #/team/3429/maps?patches=12.07,12.08         any team view, counting only those patches (kept on every link)
//   #/team/3429/playbook                         the coach's own counter-strat boards against this team
//   #/team/3429/playbook/b_3f9a1c2d7e            one board in the editor
//   #/team/3429/playbook/print                   every board of this team as a printable page (Save as PDF)
//   #/team/3429/counter                          old "Counter-Strat (soon)" link: opens (and rewrites to) .../playbook

export type Tab = 'overview' | 'matches' | 'maps' | 'players' | 'utility' | 'weapons' | 'playbook' | 'scouting'
export const TABS: { id: Tab; label: string; soon?: boolean }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'matches', label: 'Matches' },
  { id: 'maps', label: 'Maps' },
  { id: 'players', label: 'Players' },
  { id: 'utility', label: 'Utility' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'playbook', label: 'Playbook' },
]

export interface Route {
  teamId: string | null
  tab: Tab
  path: string[]
  query: Record<string, string>
}

/** Old tab names that still work: an old link opens the new tab (and the URL is rewritten to it). */
const TAB_ALIASES: Record<string, Tab> = { operator: 'weapons', counter: 'playbook' }

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, '')
  const [pathPart, queryPart = ''] = raw.split('?')
  const [, kind, id, oldTab, ...rest] = pathPart.split('/').map((s) => decodeURIComponent(s))
  const tab = (oldTab && TAB_ALIASES[oldTab]) || oldTab
  if (tab !== oldTab && kind === 'team' && id) {
    // #/team/79/operator?map=lotus -> #/team/79/weapons?map=lotus (no gun = Operator), without a new history entry
    history.replaceState(null, '', `#/${[kind, id, tab, ...rest].map(encodeURIComponent).join('/')}${queryPart ? `?${queryPart}` : ''}`)
  }
  const validTab = TABS.some((t) => t.id === tab) || tab === 'scouting' ? (tab as Tab) : 'overview'
  if (tab && validTab !== tab && kind === 'team' && id) {
    // unknown tab (#/team/79/foobar): the URL says Overview too, so the tab bar and links agree
    history.replaceState(null, '', `#/team/${encodeURIComponent(id)}${queryPart ? `?${queryPart}` : ''}`)
  }
  const query = Object.fromEntries(new URLSearchParams(queryPart))
  return kind === 'team' && id
    ? { teamId: id, tab: validTab, path: validTab === tab ? rest.filter(Boolean) : [], query }
    : { teamId: null, tab: 'overview', path: [], query: {} }
}

type Q = Record<string, string | number | undefined | null>

/** Build a link: href('3429', 'matches', ['2972936', 2], { r: 7 }) -> '#/team/3429/matches/2972936/2?r=7'. */
export function href(teamId: string, tab: Tab = 'overview', path: (string | number)[] = [], query: Q = {}) {
  // the team's patch filter (?patches=) follows every link within the same team unless the link sets it
  if (!('patches' in query)) {
    const cur = parseHash()
    if (cur.teamId === teamId && cur.query.patches) query = { ...query, patches: cur.query.patches }
  }
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v))
  const qs = q.toString().replace(/%2C/g, ',')
  return `#/team/${[teamId, tab, ...path].map((s) => encodeURIComponent(String(s))).join('/')}${qs ? `?${qs}` : ''}`
}

/** Go to a hash. replace=true swaps the current history entry (used for small steps like the round). */
export function navigate(hash: string, replace = false) {
  if (replace) {
    history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = hash.replace(/^#/, '')
  }
}

/** Tiny hash router: the URL says which team, tab and sub-page is open, so reload / back / share all work. */
export function useRoute() {
  const [route, setRoute] = useState<Route>(parseHash)
  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((teamId: string | null, tab: Tab = 'overview') => {
    navigate(teamId ? href(teamId, tab) : '#/')
  }, [])
  return { route, go }
}
