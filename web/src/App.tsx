// Recon: the coach's teams on the left, the chosen team's full page on the right.

import { useEffect, useMemo, useRef, useState } from 'react'
import { teamById } from './lib/data'
import { Sidebar } from './components/Sidebar'
import { useSidebarCollapsed } from './lib/sidebar'
import { href, useMyTeams, useRoute } from './lib/state'
import { TeamPage } from './features/team/TeamPage'
import { LegalPage } from './features/legal/Legal'
import { docFromHash, useLegalPage } from './features/legal/useLegalPage'
import { Tour } from './features/tour/Tour'
import { tourSteps } from './features/tour/steps'
import { useTour } from './lib/tour'

export default function App() {
  const { ids, add, remove } = useMyTeams()
  const { route, go } = useRoute()
  const legal = useLegalPage() // #/legal/terms, #/legal/privacy
  const sidebar = useSidebarCollapsed()
  // first-launch tour; while it points into the sidebar the sidebar opens (without changing the saved choice)
  const tour = useTour()
  const [tourSidebar, setTourSidebar] = useState(false)
  // phones / tablets / small laptops (<= 1100px): the sidebar is always the icon rail; its toggle opens the full list over the page
  const narrow = useNarrow()
  const [navOpen, setNavOpen] = useState(false)
  const collapsed = narrow ? !navOpen && !tourSidebar : sidebar.collapsed && !tourSidebar
  const overlay = narrow && !collapsed
  useEffect(() => {
    if (!overlay) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setNavOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overlay])
  const demoTeam = ids.includes('79') ? '79' : (ids[0] ?? null) // Cloud9 when it's on the list
  const tourPlan = useMemo(() => (tour.active ? tourSteps(demoTeam) : null), [tour.active, demoTeam])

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
  }, [collapsed])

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
    <div ref={appRef} className={`app${collapsed ? ' rail' : ''}${overlay ? ' nav-open' : ''}`}>
      {/* switching team keeps the tab, but not the sub-page (that match/map/player belongs to the old team) */}
      <Sidebar
        collapsed={collapsed}
        onToggle={narrow ? () => setNavOpen((o) => !o) : sidebar.toggle}
        onTour={tour.start}
        myTeams={ids} activeId={route.teamId} onOpen={(id) => { setNavOpen(false); go(id, route.tab) }} onAdd={add} onRemove={removeTeam} />
      {overlay && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}
      <main className="main">
        {legal ? (
          <LegalPage doc={legal} />
        ) : route.teamId && teamById(route.teamId) ? (
          <TeamPage key={route.teamId} teamId={route.teamId} route={route} />
        ) : route.teamId ? (
          <div className="card empty">
            <h3>Team not found</h3>
            <p>
              Team {route.teamId} isn't in the data.{' '}
              {teamById(ids[0] ?? '') ? <a href={href(ids[0])}>Back to {teamById(ids[0])!.name}</a> : 'Use “+ Add team” on the left to pick one.'}
            </p>
          </div>
        ) : (
          <div className="card empty">
            <h3>Pick a team to scout</h3>
            <p>Use “+ Add team” on the left to add any of the teams in the data to your list.</p>
          </div>
        )}
      </main>
      {tourPlan && <Tour steps={tourPlan.steps} ctx={tourPlan.ctx} onSidebar={setTourSidebar} onClose={tour.close} />}
    </div>
  )
}

const NARROW = 'screen and (max-width: 1100px)'
/** true on phone / tablet / small laptop widths (the sidebar becomes an icon rail with an overlay list) */
function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => {
    const m = window.matchMedia(NARROW)
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}
