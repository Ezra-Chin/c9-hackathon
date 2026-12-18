// Recon: the coach's teams on the left, the chosen team's full page on the right.

import { useEffect, useRef } from 'react'
import { teamById } from './lib/data'
import { Sidebar } from './components/Sidebar'
import { useSidebarCollapsed } from './lib/sidebar'
import { useMyTeams, useRoute } from './lib/state'
import { TeamPage } from './features/team/TeamPage'
import { LegalPage } from './features/legal/Legal'
import { docFromHash, useLegalPage } from './features/legal/useLegalPage'

export default function App() {
  const { ids, add, remove } = useMyTeams()
  const { route, go } = useRoute()
  const legal = useLegalPage() // #/legal/terms, #/legal/privacy
  const sidebar = useSidebarCollapsed()

  // After the sidebar finishes collapsing/expanding, tell anything that measures window size to re-measure
  // (ResizeObserver-based charts already follow the main column on their own).
  const appRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = appRef.current
    if (!el) return
    const done = (e: TransitionEvent) => e.target === el && window.dispatchEvent(new Event('resize'))
    el.addEventListener('transitionend', done)
    const fallback = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 250) // reduced motion: no transition
    return () => {
      el.removeEventListener('transitionend', done)
      window.clearTimeout(fallback)
    }
  }, [sidebar.collapsed])

  // No team in the URL (or it was removed): open the first team on the coach's list.
  useEffect(() => {
    if (!route.teamId && !legal && !docFromHash() && ids.length) go(ids[0])
  }, [route.teamId, legal, ids, go])

  // a new page starts at the top
  const pageKey = `${route.teamId}/${route.tab}/${route.path.join('/')}`
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pageKey])

  const removeTeam = (id: string) => {
    remove(id)
    if (route.teamId === id) go(ids.find((x) => x !== id) ?? null)
  }

  return (
    <div ref={appRef} className={sidebar.collapsed ? 'app rail' : 'app'}>
      {/* switching team keeps the tab, but not the sub-page (that match/map/player belongs to the old team) */}
      <Sidebar
        collapsed={sidebar.collapsed}
        onToggle={sidebar.toggle}
        myTeams={ids} activeId={route.teamId} onOpen={(id) => go(id, route.tab)} onAdd={add} onRemove={removeTeam} />
      <main className="main">
        {legal ? (
          <LegalPage doc={legal} />
        ) : route.teamId && teamById(route.teamId) ? (
          <TeamPage key={route.teamId} teamId={route.teamId} route={route} />
        ) : (
          <div className="card empty">
            <h3>Pick a team to scout</h3>
            <p>Use “+ Add team” on the left to add any of the teams in the data to your list.</p>
          </div>
        )}
      </main>
    </div>
  )
}
