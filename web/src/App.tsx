// Recon: the coach's teams on the left, the chosen team's full page on the right.

import { useEffect } from 'react'
import { teamById } from './lib/data'
import { Sidebar } from './components/Sidebar'
import { useMyTeams, useRoute } from './lib/state'
import { TeamPage } from './features/team/TeamPage'

export default function App() {
  const { ids, add, remove } = useMyTeams()
  const { route, go } = useRoute()

  // No team in the URL (or it was removed): open the first team on the coach's list.
  useEffect(() => {
    if (!route.teamId && ids.length) go(ids[0])
  }, [route.teamId, ids, go])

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
    <div className="app">
      {/* switching team keeps the tab, but not the sub-page (that match/map/player belongs to the old team) */}
      <Sidebar myTeams={ids} activeId={route.teamId} onOpen={(id) => go(id, route.tab)} onAdd={add} onRemove={removeTeam} />
      <main className="main">
        {route.teamId && teamById(route.teamId) ? (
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
