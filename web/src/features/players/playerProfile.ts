// Types + loading for one player's profile: every gun, opening duels, agents (/api/player/{team}/{player},
// pipeline/queries/player.py). Follows the team page's patch filter (?patches=), like the rest of the team page.

import { useEffect, useState } from 'react'
import { getJson, type Side } from '../../lib/data'
import { patchesQuery } from '../../lib/insights'
import { usePatch } from '../../lib/patchContext'
import type { PatchSel } from '../../lib/patch'

export type GunType = 'rifle' | 'sniper' | 'smg' | 'shotgun' | 'heavy' | 'pistol' | 'other'

export interface ProfileAgent {
  agent: string
  maps: number
  maps_won: number
  rounds: number
  rounds_won: number
  k: number
  d: number
  dmg: number
  fk: number
  fd: number
  kd: number | null
  adr: number | null
  map_win_pct: number | null
  round_win_pct: number | null
}

export interface ProfileGun {
  gun: string
  type: GunType
  kills: number
  /** share of the player's kills */
  kills_pct: number | null
  /** rounds they held it when the buy phase ended */
  held_rounds: number
  held_pct: number | null
  /** kills with it in rounds they held it at buy end */
  held_kills: number
  kpr_held: number | null
  /** rounds it was their main gun (priciest gun held at buy end) */
  main_rounds: number
  main_kills: number
  kpr_main: number | null
  /** kills with it per round they held it (main gun or sidearm); null under the API's minimum rounds. Every gun, same rule. */
  kpr: number | null
  /** first kills of the round with it */
  fk: number
}

export interface OpeningSide {
  rounds: number
  fk: number
  fd: number
  net: number
  fk_pct: number | null
  fd_pct: number | null
  won_after_fk: number
  won_after_fd: number
  won_after_fk_pct: number | null
  won_after_fd_pct: number | null
}

export interface PlayerProfile {
  /** null = the player has no maps on the picked patches */
  player: {
    id: string
    name: string
    team: { id: string; name: string }
    maps: number
    rounds: number
    main_agent: string | null
    k: number
    d: number
    kd: number | null
    adr: number | null
  } | null
  agents: ProfileAgent[]
  guns: ProfileGun[]
  types: { type: GunType; label: string; kills: number; kills_pct: number | null; fk: number; guns: string[] }[]
  opening: {
    fk: number
    fd: number
    net: number
    rounds: number
    fk_pct: number | null
    fd_pct: number | null
    by_side: Record<Side, OpeningSide>
    guns: { gun: string; type: GunType; fk: number; pct: number | null }[]
    by_map: { map: string; maps: number; rounds: number; fk: number; fd: number; net: number; fk_pct: number | null; fd_pct: number | null }[]
  } | null
  notes?: Record<string, string>
  patches: string[] | null
}

export const GUN_TYPE_LABEL: Record<GunType, string> = {
  rifle: 'Rifles',
  sniper: 'Snipers',
  smg: 'SMGs',
  shotgun: 'Shotguns',
  heavy: 'Heavy',
  pistol: 'Pistols',
  other: 'Abilities & other',
}
export const GUN_TYPE_ORDER: GunType[] = ['rifle', 'sniper', 'smg', 'shotgun', 'heavy', 'pistol', 'other']

const enc = encodeURIComponent

export const loadPlayerProfile = (teamId: string, playerId: string, sel: PatchSel) => {
  const p = patchesQuery(sel)
  return getJson<PlayerProfile>(`player/${enc(teamId)}/${enc(playerId)}${p ? `?patches=${enc(p)}` : ''}`)
}

/** The profile for the page's patch selection (undefined while loading, null if the API has none). */
export function usePlayerProfile(teamId: string, playerId: string): PlayerProfile | null | undefined {
  const { sel } = usePatch()
  const key = `${teamId}|${playerId}|${sel ? [...sel].sort().join(',') : 'all'}`
  const [state, setState] = useState<{ key: string; data: PlayerProfile | null } | null>(null)
  useEffect(() => {
    let live = true
    loadPlayerProfile(teamId, playerId, sel).then((data) => live && setState({ key, data }))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state?.key === key ? state.data : undefined
}
