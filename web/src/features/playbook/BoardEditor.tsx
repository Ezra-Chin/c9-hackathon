// Board editor: the coach's own drawing on the real minimap (left) and the board's details + evidence (right).
//
//   toolbar   select/move · agent · utility · arrow · text · zone · eraser | undo · redo · clear | callouts · export
//   map       minimap image -> data layers (evidence, faded by the opacity slider) -> callouts -> the drawing (SVG)
//   panel     title, status, round type, notes, checklist, evidence (stat + sample + Open link + layer toggle)
//
// Every change is saved on its own (debounced autosave of the whole board: fields + drawing) to the local
// playbook.duckdb through the API; the indicator next to the map says Saving… / Saved / why it couldn't save.
// Keys: V select, A agent, U utility, R arrow, T text, Z zone, E eraser, Del delete, Ctrl+Z / Ctrl+Y undo / redo,
// Esc cancel / deselect, Enter finish an arrow or zone.
//
// Split into: Toolbar.tsx (tools + tool options), useCanvasInput.ts (pointer + keys), Inspector.tsx (selected shape),
// useAutosave.ts + SaveBadge.tsx (saving), Pickers.tsx (team / agent / ability / colour), itemEdits.ts (pure edits), tools.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AGENTS, MAPS, agentName, type TeamFile } from '../../lib/data'
import { boardMaps } from './boardMaps'
import { MapPicker } from './MapPicker'
import { CalloutLabels } from '../../components/CalloutLabels'
import { MapBase } from '../../components/ui'
import { href } from '../../lib/state'
import { DataLayer } from './DataLayers'
import { Drawing } from './Drawing'
import { BoardPanel } from './BoardPanel'
import { exportBoardPng } from './exportPng'
import { useHistory } from './history'
import { PALETTE } from './shapes'
import { getBoard } from './api'
import { SIDE_LABEL, type Board, type BoardSide, type BoardSummary, type Evidence, type Item, type Team, type UtilKind, type XY } from './types'
import { Inspector } from './Inspector'
import { newId, rescaled } from './itemEdits'
import { SaveBadge } from './SaveBadge'
import { Toolbar } from './Toolbar'
import type { Tool } from './tools'
import { useAutosave } from './useAutosave'
import { useCanvasInput } from './useCanvasInput'

const CALLOUTS_KEY = 'recon.playbook.callouts'

type Meta = Omit<BoardSummary, 'id' | 'team_id' | 'position' | 'created_at' | 'updated_at'>

const roleRank: Record<string, number> = { Duelist: 0, Initiator: 1, Controller: 2, Sentinel: 3 }

export function BoardEditor({ boardId, team, onSaved }: { boardId: string; team: TeamFile; onSaved: (b: Board) => void }) {
  const [board, setBoard] = useState<Board | null | undefined>(undefined)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    getBoard(boardId)
      .then((b) => live && setBoard(b))
      .catch((e: Error) => {
        if (!live) return
        setError(e.message)
        setBoard(null)
      })
    return () => {
      live = false
    }
  }, [boardId])
  if (board === undefined) return <p className="lede">Loading the board…</p>
  if (board === null) return <div className="card empty"><h3>Couldn't open this board</h3><p>{error}</p></div>
  return <Editor initial={board} team={team} onSaved={onSaved} />
}

function Editor({ initial, team, onSaved }: { initial: Board; team: TeamFile; onSaved: (b: Board) => void }) {
  const boardId = initial.id
  const [meta, setMeta] = useState<Meta>(() => pickMeta(initial))
  const history = useHistory<Item[]>(initial.items)
  const items = history.value
  const [evidence, setEvidence] = useState<Evidence[]>(initial.evidence)

  // ---- tools
  const [tool, setTool] = useState<Tool>('select')
  const comp = team.map_pool.find((m) => m.map === meta.map)?.comps[0]?.agents ?? []
  const [agent, setAgent] = useState(comp[0] ?? Object.keys(AGENTS)[0] ?? '')
  const [side, setSide] = useState<Team>('us')
  const [util, setUtil] = useState<UtilKind>('smoke') // generic markers
  const [uAgent, setUAgent] = useState(agent) // utility tool: whose ability ('' = generic marker)
  const [ability, setAbility] = useState('')
  const [colour, setColour] = useState(PALETTE[0])
  const [dashed, setDashed] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState<XY[] | null>(null)
  const [cursor, setCursor] = useState<XY | null>(null)
  const [callouts, setCallouts] = useState(() => localStorage.getItem(CALLOUTS_KEY) !== 'off')
  const [focusText, setFocusText] = useState(0) // bumps to focus the text field of a just-placed text
  const svgRef = useRef<SVGSVGElement>(null)
  const mapRef = useRef<HTMLDivElement>(null)

  useEffect(() => localStorage.setItem(CALLOUTS_KEY, callouts ? 'on' : 'off'), [callouts])

  // ---- autosave: the whole board (fields + drawing), a moment after the last change
  const body = useMemo(() => JSON.stringify({ ...meta, items }), [meta, items])
  const { save, flush } = useAutosave(boardId, body, onSaved)

  // ---- editing helpers
  const add = (it: Item) => {
    history.set((cur) => [...cur, it])
    setSelected(it.id)
  }
  const remove = useCallback((id: string) => {
    history.set((cur) => cur.filter((it) => it.id !== id))
    setSelected((s) => (s === id ? null : s))
  }, [history])
  const patchItem = (id: string, patch: Partial<Item>, record = true) =>
    history.set((cur) => cur.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)), record)

  const finishDraft = useCallback(() => {
    if (!draft) return
    // a double-click adds the last point twice: drop points on top of the previous one
    const pts = draft.filter((p, i) => i === 0 || Math.hypot(p[0] - draft[i - 1][0], p[1] - draft[i - 1][1]) > 0.004)
    if (tool === 'arrow' && pts.length >= 2) add({ id: newId(), kind: 'arrow', points: pts, colour, dashed })
    if (tool === 'zone' && pts.length >= 3) add({ id: newId(), kind: 'zone', points: pts, colour })
    setDraft(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, tool, colour, dashed])

  const pickTool = (t: Tool) => {
    setDraft(null)
    setTool(t)
    if (t !== 'select') setSelected(null)
  }

  // ---- pointer on the map + keyboard shortcuts
  const { onPointerDown, onPointerMove, onPointerUp } = useCanvasInput({
    svgRef, history, items, tool, setTool, pickTool, map: meta.map, agent, side, util, uAgent, ability,
    selected, setSelected, draft, setDraft, setCursor, setFocusText, add, remove, finishDraft,
  })

  const mapRefData = MAPS[meta.map]
  const maps = useMemo(() => boardMaps(team), [team])
  const layers = evidence.filter((e) => e.layer_on && e.layer && e.layer.map === meta.map)
  const sel = items.find((it) => it.id === selected) ?? null
  const agents = useMemo(
    () => Object.keys(AGENTS).sort((a, b) => (roleRank[AGENTS[a].role] ?? 9) - (roleRank[AGENTS[b].role] ?? 9) || agentName(a).localeCompare(agentName(b))),
    [],
  )
  const draftShape = draft && (tool === 'arrow' || tool === 'zone') ? { kind: tool, points: cursor ? [...draft, cursor] : draft, colour, dashed } : null

  return (
    <div className="pb-editor">
      <div className="pb-canvas-col">
        <div className="pb-board-head">
          <div>
            <div className="filter-label">MAP</div>
            <MapPicker
              value={meta.map}
              maps={maps}
              played={Object.fromEntries(team.map_pool.map((p) => [p.map, p.played]))}
              onChange={(map) => {
                // keep every ability at its real size: the new minimap may have another scale
                if (map !== meta.map) history.set((cur) => rescaled(cur, meta.map, map))
                setMeta({ ...meta, map })
              }}
            />
          </div>
          <div>
            <div className="filter-label">WE PLAY</div>
            <div className="seg">
              {(['atk', 'def', 'both'] as BoardSide[]).map((s) => (
                <button key={s} className={meta.side === s ? 'on' : ''} onClick={() => setMeta({ ...meta, side: s })}>
                  {SIDE_LABEL[s]}
                </button>
              ))}
            </div>
          </div>
          <SaveBadge save={save} onRetry={() => void flush()} />
        </div>

        {/* ---------------- toolbar */}
        <Toolbar
          tool={tool}
          pickTool={pickTool}
          history={history}
          items={items}
          callouts={callouts}
          setCallouts={setCallouts}
          onExport={() => exportBoardPng({ ...initial, ...meta, items, evidence }, mapRef.current!, callouts, team.team.name).catch((e: Error) => alert(`Couldn't export: ${e.message}`))}
          teamName={team.team.name}
          map={meta.map}
          comp={comp}
          agents={agents}
          agent={agent}
          setAgent={setAgent}
          side={side}
          setSide={setSide}
          util={util}
          setUtil={setUtil}
          uAgent={uAgent}
          setUAgent={setUAgent}
          ability={ability}
          setAbility={setAbility}
          colour={colour}
          setColour={setColour}
          dashed={dashed}
          setDashed={setDashed}
          draft={draft}
          finishDraft={finishDraft}
        />

        {/* ---------------- the map: minimap, data layers, callouts, drawing */}
        <div className="pb-map-frame">
          <div ref={mapRef} className={`minimap pb-map tool-${tool}`}>
            {mapRefData && <MapBase src={mapRefData.minimap} name={mapRefData.name} />}
            <div className="pb-layers" style={{ opacity: meta.layer_opacity }}>
              {layers.map((e, i) => (
                <DataLayer key={e.id} layer={e.layer!} tone={i} />
              ))}
            </div>
            {callouts && mapRefData && <CalloutLabels callouts={mapRefData.callouts} />}
            <svg
              ref={svgRef}
              className="pb-svg"
              viewBox="0 0 1000 1000"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={() => setCursor(null)}
              onDoubleClick={finishDraft}
            >
              <Drawing items={items} selected={selected} draft={draftShape} handles={tool === 'select'} />
            </svg>
          </div>
        </div>

        {/* ---------------- the selected shape */}
        {sel && (
          <Inspector key={sel.id} item={sel} map={meta.map} focus={focusText} patch={patchItem} checkpoint={history.checkpoint} dropEmpty={history.dropEmptyCheckpoint} onDelete={() => remove(sel.id)} />
        )}
      </div>

      <BoardPanel
        meta={meta}
        setMeta={setMeta}
        evidence={evidence}
        setEvidence={setEvidence}
        boardMap={meta.map}
        sources={[
          { label: 'Map', href: href(team.team.id, 'maps', [meta.map]) },
          { label: 'Utility', href: href(team.team.id, 'utility', [], { map: meta.map }) },
          { label: 'Weapons', href: href(team.team.id, 'weapons', [], { map: meta.map }) },
        ]}
      />
    </div>
  )
}

function pickMeta(b: Board): Meta {
  const { title, map, side, round_type, status, notes, checklist, layer_opacity } = b
  return { title, map, side, round_type, status, notes, checklist, layer_opacity }
}
