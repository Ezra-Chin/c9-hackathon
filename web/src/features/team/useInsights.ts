// Loads the insights file (league baseline) for a team + the page's patch selection from the local API (/api/insights/{team}).

import { useEffect, useState } from 'react'
import { usePatch } from '../../lib/patchContext'
import { loadInsights, type InsightsFile } from '../../lib/insights'

/** The insights file for a team + patch selection (undefined while loading, null if the API has none). */
export function useInsights(teamId: string): InsightsFile | null | undefined {
  const { sel } = usePatch()
  const key = `${teamId}|${sel ? [...sel].sort().join(',') : 'all'}`
  const [state, setState] = useState<{ key: string; data: InsightsFile | null } | null>(null)
  useEffect(() => {
    let live = true
    loadInsights(teamId, sel).then((data) => live && setState({ key, data }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state?.key === key ? state.data : undefined
}

