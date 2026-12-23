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

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { Dropdown } from '../../components/Dropdown'
import { AGENTS, MAPS, agentName, mapName, type TeamFile } from '../../lib/data'
import { boardMaps } from './boardMaps'
import { AgentMenu } from './AgentMenu'
import { MapPicker } from './MapPicker'
import { CalloutLabels } from '../../components/CalloutLabels'
import { AgentIcon, MapBase } from '../../components/ui'
import { href } from '../../lib/state'
import { plural } from '../../lib/text'
import { DataLayer } from './DataLayers'
import { Drawing, type Handle } from './Drawing'
import { BoardPanel } from './BoardPanel'
import { exportBoardPng } from './exportPng'
import { useHistory } from './history'
import { PALETTE, TEAM_COLOUR, UTIL, UTIL_KINDS, itemLabel, moved, utilOf } from './shapes'
import { abilityRef, footprintOf, hasAngle, isBar, isPoint, isWhole, kitOf, mapScale, metres, POINT_R, sizeFor, type SizeFields } from './abilities'
import { getBoard, updateBoard } from './api'
import { SIDE_LABEL, type Board, type BoardSide, type BoardSummary, type Evidence, type Item, type Team, type UtilKind, type UtilityItem, type XY } from './types'

type Tool = 'select' | 'agent' | 'utility' | 'arrow' | 'text' | 'zone' | 'eraser'
const TOOLS: { id: Tool; label: string; icon: string; key: string; hint: string }[] = [
  { id: 'select', label: 'Select', icon: '⬚', key: 'V', hint: 'click to select, drag to move' },
  { id: 'agent', label: 'Agent', icon: '◉', key: 'A', hint: 'pick an agent below, click the map to place it' },
  { id: 'utility', label: 'Utility', icon: '◎', key: 'U', hint: 'pick an agent and one of their abilities below, click the map to place it (then back to Select to move or turn it)' },
  { id: 'arrow', label: 'Arrow', icon: '↗', key: 'R', hint: 'click points, double-click (or Enter) to finish' },
  { id: 'text', label: 'Text', icon: 'T', key: 'T', hint: 'click the map, then type' },
  { id: 'zone', label: 'Zone', icon: '⬠', key: 'Z', hint: 'click corners, double-click (or Enter) to finish' },
  { id: 'eraser', label: 'Eraser', icon: '⌫', key: 'E', hint: 'click (or drag over) shapes to delete them' },
]

const AUTOSAVE_MS = 700
const RETRY_MS = 4000
const CALLOUTS_KEY = 'recon.playbook.callouts'

type SaveState = { kind: 'saved'; at: Date | null } | { kind: 'pending' } | { kind: 'saving' } | { kind: 'error'; message: string }
type Meta = Omit<BoardSummary, 'id' | 'team_id' | 'position' | 'created_at' | 'updated_at'>

const newId = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const roleRank: Record<string, number> = { Duelist: 0, Initiator: 1, Controller: 2, Sentinel: 3 }
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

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
  // the parent's callback, through a ref: the save functions below stay the same for the board's lifetime
  const savedCb = useRef(onSaved)
  useEffect(() => {
    savedCb.current = onSaved
  }, [onSaved])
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
  const drag = useRef<{ id: string; start: XY; orig: Item; moved: boolean; handle?: Handle } | null>(null)
  const erasing = useRef(false)

  useEffect(() => localStorage.setItem(CALLOUTS_KEY, callouts ? 'on' : 'off'), [callouts])

  // ---- autosave: the whole board (fields + drawing), a moment after the last change
  const [save, setSave] = useState<SaveState>({ kind: 'saved', at: null })
  const body = useMemo(() => JSON.stringify({ ...meta, items }), [meta, items])
  const savedBody = useRef(body)
  const latest = useRef(body)
  const inFlight = useRef(false)
  const retry = useRef<() => void>(() => {}) // flush() again later (a ref: flush can't name itself)
  useEffect(() => {
    latest.current = body
  }, [body])

  const flush = useCallback(async () => {
    if (inFlight.current || latest.current === savedBody.current) return
    inFlight.current = true
    const sending = latest.current
    setSave({ kind: 'saving' })
    try {
      const b = await updateBoard(boardId, JSON.parse(sending))
      savedBody.current = sending
      savedCb.current(b)
      setSave(latest.current === sending ? { kind: 'saved', at: new Date() } : { kind: 'pending' })
    } catch (e) {
      setSave({ kind: 'error', message: (e as Error).message })
      setTimeout(() => retry.current(), RETRY_MS) // e.g. DataGrip let go of the file: try again on its own
    } finally {
      inFlight.current = false
    }
    if (latest.current !== savedBody.current) setTimeout(() => retry.current(), AUTOSAVE_MS)
  }, [boardId])
  useEffect(() => {
    retry.current = () => void flush()
  }, [flush])

  useEffect(() => {
    if (body === savedBody.current) return
    setSave((s) => (s.kind === 'error' ? s : { kind: 'pending' }))
    const t = setTimeout(() => void flush(), AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [body, flush])

  // leaving the board (another board, another tab) or closing the page: save what's left
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (latest.current !== savedBody.current) {
        void flush()
        e.preventDefault()
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      if (latest.current !== savedBody.current && !inFlight.current) void updateBoard(boardId, JSON.parse(latest.current)).then(savedCb.current, () => {})
    }
  }, [boardId, flush])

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

  // ---- pointer on the map
  const toXY = (e: { clientX: number; clientY: number }): XY => {
    const r = svgRef.current!.getBoundingClientRect()
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)]
  }
  const idAt = (el: Element | null) => el?.closest?.('[data-id]')?.getAttribute('data-id') ?? null

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const p = toXY(e)
    const id = idAt(e.target as Element)
    switch (tool) {
      case 'select': {
        setSelected(id)
        const it = id ? items.find((x) => x.id === id) : undefined
        if (it) {
          history.checkpoint()
          // a handle of the selected utility marker: resize or rotate it instead of moving it
          const handle = (e.target as Element).closest?.('[data-handle]')?.getAttribute('data-handle') as Handle | undefined
          drag.current = { id: it.id, start: p, orig: it, moved: false, handle }
          svgRef.current!.setPointerCapture(e.pointerId)
        }
        break
      }
      case 'agent':
        if (agent) add({ id: newId(), kind: 'agent', x: p[0], y: p[1], agent, team: side })
        break
      case 'utility': {
        const ab = uAgent ? (abilityRef(uAgent, ability) ?? kitOf(uAgent)[0]) : undefined
        const kind = ab ? footprintOf(ab.id) : util
        const size = sizeFor(ab?.id, kind, meta.map)
        add({
          id: newId(), kind: 'utility', x: p[0], y: p[1], util: kind, team: side,
          ...withoutEmpty(size),
          ...(hasAngle({ util: kind, ability: ab?.id, ...size }) ? { angle: 0 } : {}),
          ...(ab ? { agent: uAgent, ability: ab.id } : {}),
        })
        // one ability per click: back to the pointer so it can be moved / turned / resized straight away
        setTool('select')
        break
      }
      case 'text':
        add({ id: newId(), kind: 'text', x: p[0], y: p[1], text: 'Text', colour: '#e6edf3' })
        setTool('select')
        setFocusText((n) => n + 1)
        break
      case 'arrow':
      case 'zone':
        setDraft((d) => [...(d ?? []), p])
        break
      case 'eraser':
        if (id) remove(id)
        erasing.current = true
        svgRef.current!.setPointerCapture(e.pointerId)
        break
    }
  }
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const p = toXY(e)
    if (draft) setCursor(p)
    const d = drag.current
    if (d) {
      const dx = p[0] - d.start[0]
      const dy = p[1] - d.start[1]
      if (!d.moved && Math.hypot(dx, dy) < 0.003) return
      d.moved = true
      const next = d.handle && d.orig.kind === 'utility' ? handled(d.orig, d.handle, d.start, p, e.shiftKey) : moved(d.orig, dx, dy)
      history.set((cur) => cur.map((it) => (it.id === d.id ? next : it)), false)
    }
    if (erasing.current && e.buttons & 1) {
      const id = idAt(document.elementFromPoint(e.clientX, e.clientY))
      if (id) remove(id)
    }
  }
  const onPointerUp = () => {
    if (drag.current && !drag.current.moved) history.dropEmptyCheckpoint()
    drag.current = null
    erasing.current = false
  }

  // ---- keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = isTyping(e.target)
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape') {
        if (typing) (e.target as HTMLElement).blur()
        else if (draft) setDraft(null)
        else setSelected(null)
        return
      }
      if (typing) return
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) history.redo()
        else history.undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        history.redo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault()
        remove(selected)
      } else if (e.key === 'Enter' && draft) {
        finishDraft()
      } else if (!mod && !e.altKey) {
        const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase())
        if (t) pickTool(t.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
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
        <div className="card pb-toolbar">
          <div className="pb-tools">
            {TOOLS.map((t) => (
              <button key={t.id} className={tool === t.id ? 'on' : ''} onClick={() => pickTool(t.id)} title={`${t.label} (${t.key}): ${t.hint}`} aria-label={t.label}>
                <span className="pb-ico" aria-hidden>
                  {t.icon}
                </span>
                <span className="pb-lbl">{t.label}</span>
              </button>
            ))}
            <span className="pb-sep" />
            <span className="pb-group">
              <button onClick={history.undo} disabled={!history.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
                ↶
              </button>
              <button onClick={history.redo} disabled={!history.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
                ↷
              </button>
              <button onClick={() => items.length && history.set(() => [])} disabled={!items.length} title="Clear the drawing (Ctrl+Z brings it back)" aria-label="Clear">
                <svg className="pb-svg-ico" viewBox="0 0 24 24" aria-hidden>
                  <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5" />
                </svg>
              </button>
            </span>
            <span className="pb-sep" />
            <button className={callouts ? 'pb-toggle on' : 'pb-toggle'} aria-pressed={callouts} onClick={() => setCallouts(!callouts)} title="Callout names on the minimap" aria-label="Callouts">
              <svg className="pb-svg-ico" viewBox="0 0 24 24" aria-hidden>
                <path d="M4 5.5h16v10H13l-4 3.5v-3.5H4z" />
                <path d="M8 9.5h8M8 12.5h5" />
              </svg>
            </button>
            <span className="pb-tools-end">
              <Shortcuts />
              <button
                className="pb-export"
                onClick={() => exportBoardPng({ ...initial, ...meta, items, evidence }, mapRef.current!, callouts, team.team.name).catch((e: Error) => alert(`Couldn't export: ${e.message}`))}
                title="Download this board as a PNG (map, layers, drawing, title and notes)"
              >
                <svg className="pb-svg-ico" viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
                </svg>
                Export PNG
              </button>
            </span>
          </div>

          {/* options for the current tool */}
          <div className="pb-options">
            {tool === 'agent' && (
              <>
                <TeamToggle value={side} onChange={setSide} />
                {side === 'them' && comp.length > 0 && (
                  <div className="pb-palette" title={`${team.team.name}'s most played comp on ${mapName(meta.map)}`}>
                    <span className="filter-label">THEIR {mapName(meta.map).toUpperCase()} COMP</span>
                    {comp.map((a) => (
                      <AgentPick key={`c-${a}`} agent={a} on={agent === a} onPick={setAgent} />
                    ))}
                  </div>
                )}
                <AgentMenu agents={agents} value={agent} onPick={setAgent} />
              </>
            )}
            {tool === 'utility' && (
              <>
                <TeamToggle value={side} onChange={setSide} />
                {side === 'them' && comp.length > 0 && (
                  <div className="pb-palette" title={`${team.team.name}'s most played comp on ${mapName(meta.map)}`}>
                    <span className="filter-label">THEIR {mapName(meta.map).toUpperCase()} COMP</span>
                    {comp.map((a) => (
                      <AgentPick key={`c-${a}`} agent={a} on={uAgent === a} onPick={setUAgent} />
                    ))}
                  </div>
                )}
                <AgentMenu agents={agents} value={uAgent} onPick={setUAgent} generic />
                {uAgent && kitOf(uAgent).length > 0 ? (
                  <AbilityPick agent={uAgent} value={abilityRef(uAgent, ability)?.id ?? kitOf(uAgent)[0].id} onPick={setAbility} />
                ) : (
                  <div className="seg">
                    {UTIL_KINDS.map((k) => (
                      <button key={k} className={util === k ? 'on' : ''} onClick={() => setUtil(k)}>
                        <i className="pb-swatch" style={{ background: UTIL[k].stroke }} />
                        {UTIL[k].label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {(tool === 'arrow' || tool === 'zone') && (
              <>
                <Swatches value={colour} onChange={setColour} />
                {tool === 'arrow' && (
                  <div className="seg">
                    <button className={!dashed ? 'on' : ''} onClick={() => setDashed(false)}>
                      Solid (move)
                    </button>
                    <button className={dashed ? 'on' : ''} onClick={() => setDashed(true)}>
                      Dashed (fake / rotate)
                    </button>
                  </div>
                )}
                {draft && (
                  <button className="mv-mini" onClick={finishDraft}>
                    finish ({plural(draft.length, 'point')})
                  </button>
                )}
              </>
            )}
          </div>
        </div>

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

function SaveBadge({ save, onRetry }: { save: SaveState; onRetry: () => void }) {
  // "✓ Saved" only flashes for a moment after a real save, then fades out.
  // While there are unsaved changes we keep a warning visible so the coach doesn't close the tab.
  const savedAt = save.kind === 'saved' ? save.at : null
  const [expired, setExpired] = useState<Date | null>(null) // the save whose flash has already faded
  useEffect(() => {
    if (!savedAt) return
    const t = setTimeout(() => setExpired(savedAt), 2500)
    return () => clearTimeout(t)
  }, [savedAt])
  const flash = savedAt !== null && savedAt !== expired

  if (save.kind === 'error')
    return (
      <div className="pb-save bad" title={save.message}>
        Not saved: {save.message}{' '}
        <button className="mv-mini" onClick={onRetry}>
          retry
        </button>
      </div>
    )
  if (save.kind === 'saving' || save.kind === 'pending')
    return <div className="pb-save saving">Saving…</div>
  return (
    <div className={flash ? 'pb-save saved' : 'pb-save saved hide'} aria-live="polite">
      ✓ Saved
    </div>
  )
}

/** The keyboard shortcuts, behind a small keyboard button (hover or focus shows them). */
function Shortcuts() {
  const rows: [string, string][] = [
    ...TOOLS.map((t): [string, string] => [t.key, t.label]),
    ['Del', 'Delete the selected shape'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['Enter / double-click', 'Finish an arrow or zone'],
    ['Esc', 'Cancel / deselect'],
  ]
  return (
    <span className="pb-keys">
      <button type="button" className="pb-keys-btn" aria-label="Keyboard shortcuts">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
          <rect x="2.5" y="6" width="19" height="12" rx="2" />
          <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6.5 14h11" />
        </svg>
      </button>
      <span className="pb-keys-pop" role="tooltip">
        {rows.map(([k, what]) => (
          <span key={k} className="pb-keys-row">
            <kbd>{k}</kbd>
            <span>{what}</span>
          </span>
        ))}
      </span>
    </span>
  )
}

function TeamToggle({ value, onChange }: { value: Team; onChange: (t: Team) => void }) {
  return (
    <div className="seg pb-team" title="Blue ring = our team, red ring = the team we scout">
      {(['us', 'them'] as Team[]).map((t) => (
        <button key={t} className={value === t ? 'on' : ''} onClick={() => onChange(t)}>
          <i className="pb-swatch" style={{ background: TEAM_COLOUR[t] }} />
          {t === 'us' ? 'Us' : 'Them'}
        </button>
      ))}
    </div>
  )
}

function AgentPick({ agent, on, onPick }: { agent: string; on: boolean; onPick: (a: string) => void }) {
  return (
    <button className={on ? 'pb-agent on' : 'pb-agent'} onClick={() => onPick(agent)} title={agentName(agent)}>
      <AgentIcon agent={agent} size={28} />
    </button>
  )
}

/** An agent's abilities (C Q E X) as icon buttons, named like the Utility tab. Footprint colour underlines each. */
function AbilityPick({ agent, value, onPick }: { agent: string; value: string; onPick: (id: string) => void }) {
  return (
    <div className="seg pb-abilities">
      {kitOf(agent).map((k) => (
        <button key={k.id} className={value === k.id ? 'on' : ''} onClick={() => onPick(k.id)} title={`${agentName(agent)} · ${k.name} (${k.key}) · draws as ${utilOf(footprintOf(k.id)).label.toLowerCase()}`}>
          <img className="pb-ab-icon" src={k.icon} alt="" style={{ borderColor: utilOf(footprintOf(k.id)).stroke }} />
          <span className="pb-ab-key">{k.key}</span>
          {k.name}
        </button>
      ))}
    </div>
  )
}

function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="pb-swatches">
      {PALETTE.map((c) => (
        <button key={c} className={value === c ? 'on' : ''} style={{ background: c }} onClick={() => onChange(c)} aria-label={`color ${c}`} />
      ))}
    </div>
  )
}

/** A utility marker with one of its handles dragged to `p` (minimap 0-1):
 *  'size'   the edge / end follows the pointer (radius = distance from the centre; walls and strips: half the length)
 *  'rotate' the marker turns to face the pointer, in 5° steps (Shift = free). Walls and strips look the same turned
 *           by 180°, so their angle stays within -90..90 like the slider; cones go all the way round. */
function handled(it: UtilityItem, handle: Handle, start: XY, p: XY, free: boolean): UtilityItem {
  const dx = p[0] - it.x
  const dy = p[1] - it.y
  if (handle === 'size') {
    // grows / shrinks by how much further from the centre the pointer is than where the drag started
    const grow = Math.hypot(dx, dy) - Math.hypot(start[0] - it.x, start[1] - it.y)
    return { ...it, radius: Math.min(Math.max(it.radius + grow, 0.004), 1.5) }
  }
  let a = (Math.atan2(dy, dx) * 180) / Math.PI
  if (!free) a = Math.round(a / 5) * 5
  if (it.arc == null) a = ((((a + 90) % 180) + 180) % 180) - 90
  return { ...it, angle: Math.round(a * 10) / 10 }
}

/** Size fields without the undefined ones (so a placed marker doesn't save `width: null` etc.). */
function withoutEmpty(s: SizeFields): SizeFields {
  return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)) as SizeFields
}

/** A utility marker switched to another agent: their first ability (or back to a generic marker with the same footprint). */
function withAgent(it: UtilityItem, agent: string, map: string): Partial<UtilityItem> {
  if (!agent || !kitOf(agent).length) return { agent: undefined, ability: undefined, ...sizeFor(undefined, it.util, map) }
  return withAbility(it, agent, kitOf(agent)[0].id, map)
}

/** A utility marker switched to another ability: its footprint and real size on this map (angle kept). */
function withAbility(it: UtilityItem, agent: string, ability: string, map: string): Partial<UtilityItem> {
  const util = footprintOf(ability)
  const size = sizeFor(ability, util, map)
  return { agent, ability, util, ...size, angle: hasAngle({ util, ability, ...size }) ? (it.angle ?? 0) : undefined }
}

/** Every utility marker resized for another map (sizes are metres in game, and each minimap has its own scale). */
function rescaled(items: Item[], from: string, to: string): Item[] {
  const k = mapScale(to) / mapScale(from)
  if (k === 1) return items
  return items.map((it) =>
    it.kind !== 'utility' || isWhole(it.ability) || (isPoint(it.ability) && it.radius === POINT_R)
      ? it
      : { ...it, radius: it.radius * k, ...(it.width != null ? { width: it.width * k } : {}) },
  )
}

/** The size of a utility marker in metres at this map's scale, with a way back to the ability's real size.
 *  No-area abilities (dashes, flashes, guns) and whole-map walls have no size to change. */
function SizeSlider({
  item,
  map,
  live,
  onChange,
}: {
  item: UtilityItem
  map: string
  live: Record<string, () => void>
  onChange: (radius: number, record: boolean) => void
}) {
  if (isPoint(item.ability) || isWhole(item.ability)) return null
  const k = mapScale(map)
  const bar = isBar(item) // walls / strips show their full length
  const toRadius = (m: number) => (bar ? m / 2 : m) * k
  const real = sizeFor(item.ability, item.util, map).radius
  const now = metres(item, map)
  const realM = metres({ ...item, radius: real }, map)
  const max = Math.ceil(Math.max(realM, now, 10))
  const fmt = (m: number) => (m >= 10 ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, ''))
  return (
    <label className="pb-range" title={`${bar ? 'Length' : 'Radius'} in metres, at this map's scale${item.ability ? ` (real size ${fmt(realM)} m)` : ''}`}>
      {bar ? 'length' : 'radius'}
      <input type="range" min={0.5} max={max} step={0.05} value={now} {...live} onChange={(e) => onChange(toRadius(Number(e.target.value)), false)} />
      <span className="pb-size-m">{fmt(now)} m</span>
      {item.ability && Math.abs(item.radius - real) > 1e-6 && (
        <button type="button" className="pb-size-reset" onClick={() => onChange(real, true)} title="Back to the ability's real size">
          reset
        </button>
      )}
    </label>
  )
}

/** Change the selected shape: team, kind, size, colour, text. Text / sliders are one undo step per edit. */
function Inspector({
  item,
  map,
  focus,
  patch,
  checkpoint,
  dropEmpty,
  onDelete,
}: {
  item: Item
  map: string
  focus: number
  patch: (id: string, p: Partial<Item>, record?: boolean) => void
  checkpoint: () => void
  dropEmpty: () => void
  onDelete: () => void
}) {
  const textRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus && item.kind === 'text') {
      textRef.current?.focus()
      textRef.current?.select()
    }
    // only when a text was just placed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])
  // a gesture (typing, sliding) = one undo step: checkpoint on focus, live changes without new steps
  const live = { onFocus: checkpoint, onPointerDown: checkpoint, onBlur: dropEmpty, onPointerUp: dropEmpty }
  const p = (x: Partial<Item>, record = true) => patch(item.id, x, record)
  return (
    <div className="pb-inspector">
      <span className="pb-sel-label">
        {item.kind === 'agent' && <AgentIcon agent={item.agent} size={22} />}
        {item.kind === 'utility' && item.agent && <AgentIcon agent={item.agent} size={22} />}
        {itemLabel(item)}
      </span>
      {(item.kind === 'agent' || item.kind === 'utility') && <TeamToggle value={item.team} onChange={(t) => p({ team: t })} />}
      {item.kind === 'utility' && (
        <>
          <Dropdown
            size="sm"
            aria-label="Agent"
            title="Whose ability (Generic = a plain marker)"
            value={item.agent ?? ''}
            onChange={(v) => p(withAgent(item, v, map))}
            options={[
              { value: '', label: 'Generic' },
              ...Object.keys(AGENTS)
                .sort((a, b) => agentName(a).localeCompare(agentName(b)))
                .map((a) => ({ value: a, label: agentName(a), icon: <AgentIcon agent={a} size={22} /> })),
            ]}
          />
          {item.agent && kitOf(item.agent).length > 0 ? (
            <AbilityPick agent={item.agent} value={item.ability ?? ''} onPick={(id) => p(withAbility(item, item.agent!, id, map))} />
          ) : (
            <Dropdown<UtilKind>
              size="sm"
              aria-label="Utility type"
              value={item.util}
              onChange={(v) => {
                const size = sizeFor(undefined, v, map)
                p({ util: v, ...size, angle: hasAngle({ util: v, ...size }) ? (item.angle ?? 0) : undefined })
              }}
              options={UTIL_KINDS.map((k) => ({ value: k, label: UTIL[k].label }))}
            />
          )}
          <SizeSlider item={item} map={map} live={live} onChange={(radius, record) => p({ radius }, record)} />
          {hasAngle(item) && (
            <label className="pb-range">
              angle
              <input type="range" min={item.arc != null ? -180 : -90} max={item.arc != null ? 180 : 90} step={5} value={item.angle ?? 0} {...live} onChange={(e) => p({ angle: Number(e.target.value) }, false)} />
            </label>
          )}
        </>
      )}
      {(item.kind === 'arrow' || item.kind === 'zone' || item.kind === 'text') && (
        <Swatches value={item.kind === 'text' ? (item.colour ?? '#e6edf3') : item.colour} onChange={(c) => p({ colour: c })} />
      )}
      {item.kind === 'arrow' && (
        <label className="pb-check">
          <input type="checkbox" checked={item.dashed} onChange={() => p({ dashed: !item.dashed })} />
          dashed
        </label>
      )}
      {item.kind === 'text' && (
        <input ref={textRef} className="pb-text-input" value={item.text} maxLength={80} {...live} onChange={(e) => p({ text: e.target.value }, false)} />
      )}
      {item.kind === 'zone' && (
        <input className="pb-text-input" placeholder="label (optional)" value={item.label ?? ''} maxLength={40} {...live} onChange={(e) => p({ label: e.target.value }, false)} />
      )}
      <button className="pb-del" onClick={onDelete} title="Delete (Del)">
        Delete
      </button>
    </div>
  )
}
