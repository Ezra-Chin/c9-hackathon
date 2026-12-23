// Playbook data: the coach's own counter-strategy boards, stored by the local API in pipeline/out/playbook.duckdb
// (a separate file from the match database; schema in pipeline/playbook_db.py, endpoints in pipeline/playbook_api.py).
//
// Every position on a board is in MINIMAP space: 0-1 across and 0-1 down the map's minimap image, the same space as
// every other position in Recon, so drawings line up with the data layers at any size.

import type { RoundTypeFilter } from '../../lib/economy'
import type { Side } from '../../lib/data'

export type BoardSide = 'atk' | 'def' | 'both'
/** 'bonus' = round 3 / 15 after winning the pistol and the conversion round (as everywhere else in Recon). */
export type BoardRoundType = 'any' | 'pistol' | 'eco' | 'force' | 'full' | 'bonus'
export type BoardStatus = 'idea' | 'practising' | 'ready'
export type XY = [number, number]

export const SIDE_LABEL: Record<BoardSide, string> = { atk: 'Attack', def: 'Defense', both: 'Both sides' }
export const ROUND_LABEL: Record<BoardRoundType, string> = { any: 'Any round', pistol: 'Pistol', eco: 'Eco', force: 'Force', full: 'Full buy', bonus: 'Bonus' }
export const STATUS_LABEL: Record<BoardStatus, string> = { idea: 'Idea', practising: 'Practicing', ready: 'Ready' }

// ---------------------------------------------------------------- the drawing (board_items)

/** Whose piece it is: our team (blue ring) or the scouted opponent (red ring). */
export type Team = 'us' | 'them'
/** A utility marker's footprint (shape + colour). Old boards only have this; newer markers also name the ability. */
export type UtilKind = 'smoke' | 'flash' | 'molly' | 'wall' | 'trap' | 'recon' | 'stun' | 'other'

export interface AgentItem {
  id: string
  kind: 'agent'
  x: number
  y: number
  agent: string
  team: Team
}
export interface UtilityItem {
  id: string
  kind: 'utility'
  x: number
  y: number
  /** the footprint drawn; for a specific ability, the one abilities.ts maps it to */
  util: UtilKind
  /** in minimap units (0.03 = 3% of the map width); walls and strips: half the length */
  radius: number
  team: Team
  /** walls, strips, cones and traps: degrees */
  angle?: number
  /** strips (Fault Line, Nightfall, a Sage wall): full width in minimap units; missing = a thin wall / a circle */
  width?: number
  /** a cone of this many degrees (Bassquake) instead of a full circle */
  arc?: number
  /** two strips at right angles (Deadlock's Barrier Mesh) */
  cross?: boolean
  /** a specific ability ('viper' + 'toxic-screen', GRID ids as in the Utility tab); both missing = a generic marker */
  agent?: string
  ability?: string
}
export interface ArrowItem {
  id: string
  kind: 'arrow'
  points: XY[]
  colour: string
  dashed: boolean
}
export interface TextItem {
  id: string
  kind: 'text'
  x: number
  y: number
  text: string
  colour?: string
}
export interface ZoneItem {
  id: string
  kind: 'zone'
  points: XY[]
  colour: string
  label?: string
}
export type Item = AgentItem | UtilityItem | ArrowItem | TextItem | ZoneItem

// ---------------------------------------------------------------- evidence (board_evidence)

export type EvidenceType = 'habit' | 'utility' | 'weapons' | 'first_contact' | 'match_round' | 'map'

/** How to redraw a piece of evidence as a data layer under the drawing (read by DataLayers.tsx). */
export type Layer =
  | {
      kind: 'utility'
      team: string
      map: string
      file: string // utility summary file, e.g. 'haven_cypher.json'
      agent: string
      ability: string
      side: Side
      round_type: RoundTypeFilter
      /** null = all games; otherwise the game keys the Utility tab had selected (patch filter / match scope) */
      games: string[] | null
    }
  | {
      kind: 'weapon'
      team: string
      map: string
      gun: string
      player: string
      side: Side | ''
      fb: boolean
      pos: 'shooter' | 'victim'
      patches: string // '' = all patches, else '12.07,12.08' (the ?patches= value)
    }
  | {
      kind: 'first_contact'
      team: string
      map: string
      side: 'all' | Side
      which: 'fk' | 'fd' // where they get the first kill | where they lose the first duel
      patches: string
      /** the Maps tab's first contact round type filter (missing on older boards = all rounds) */
      round_type?: RoundTypeFilter
    }

export const EVIDENCE_LABEL: Record<EvidenceType, string> = {
  habit: 'Habit',
  utility: 'Utility',
  weapons: 'Weapons',
  first_contact: 'First contact',
  match_round: 'Match round',
  map: 'Map',
}

export interface Evidence {
  id: string
  type: EvidenceType
  title: string
  stat: string
  sample: string
  /** Recon hash route of the view, filters included ('#/team/79/utility?map=haven&agent=cypher&side=defender') */
  route: string
  layer: Layer | null
  layer_on: boolean
  added_at: string
}
export type EvidenceIn = Pick<Evidence, 'type' | 'title' | 'stat' | 'sample' | 'route' | 'layer'> & { layer_on?: boolean }

// ---------------------------------------------------------------- boards

export interface CheckItem {
  text: string
  done: boolean
}

export interface BoardSummary {
  id: string
  team_id: string
  title: string
  map: string
  side: BoardSide
  round_type: BoardRoundType
  status: BoardStatus
  notes: string
  checklist: CheckItem[]
  layer_opacity: number
  position: number
  created_at: string
  updated_at: string
}
/** In the list: how many shapes / evidence items. */
export type BoardListItem = BoardSummary & { items: number; evidence: number }
export type Board = BoardSummary & { items: Item[]; evidence: Evidence[] }

/** What the editor's autosave sends (any subset). */
export type BoardPatch = Partial<Pick<Board, 'title' | 'map' | 'side' | 'round_type' | 'status' | 'notes' | 'checklist' | 'layer_opacity' | 'items'>>
