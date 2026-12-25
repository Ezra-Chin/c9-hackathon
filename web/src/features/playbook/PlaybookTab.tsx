// Playbook tab (#/team/{id}/playbook[/{board}]): the coach's OWN counter-strategy boards against this team.
// Recon doesn't invent the strategy: it gives the coach a drawing board on the real minimap, keeps their boards
// (pipeline/out/playbook.duckdb, on this computer), and puts Recon's numbers next to them as evidence + data layers.
//
//   [ board list: search, filters, new ]  [ board editor (BoardEditor.tsx) ]
//   #/team/{id}/playbook/print = every board as a printable page (PrintPlaybook.tsx)

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Dropdown } from '../../components/Dropdown'
import { MAPS, mapName, shortDate, type TeamFile } from '../../lib/data'
import { href, navigate } from '../../lib/state'
import { ofText, plural } from '../../lib/text'
import { BoardEditor } from './BoardEditor'
import { PrintPlaybook } from './PrintPlaybook'
import { createBoard, deleteBoard, duplicateBoard, listBoards, reorderBoards } from './api'
import { ROUND_LABEL, SIDE_LABEL, STATUS_LABEL, type Board, type BoardListItem, type BoardSide, type BoardStatus } from './types'
import './playbook.css'

export function PlaybookTab({ team, path }: { team: TeamFile; path: string[] }) {
  if (path[0] === 'print') return <PrintPlaybook team={team} />
  return <Boards team={team} boardId={path[0]} />
}

function Boards({ team, boardId }: { team: TeamFile; boardId?: string }) {
  const teamId = team.team.id
  const [boards, setBoards] = useState<BoardListItem[] | undefined>(undefined)
  const [error, setError] = useState('')
  const fail = (e: Error) => setError(e.message)

  useEffect(() => {
    listBoards(teamId).then(
      (b) => {
        setBoards(b)
        setError('')
      },
      (e: Error) => {
        setError(e.message)
        setBoards([])
      },
    )
  }, [teamId])

  // no board in the URL: open the first one
  useEffect(() => {
    if (!boardId && boards?.length) navigate(href(teamId, 'playbook', [boards[0].id]), true)
  }, [boardId, boards, teamId])

  // the editor saved: refresh that board's line in the list (title, status, counts)
  const onSaved = useCallback(
    (b: Board) => setBoards((cur) => cur?.map((x) => (x.id === b.id ? { ...x, ...b, items: b.items.length, evidence: b.evidence.length } : x))),
    [],
  )

  const open = (id: string) => navigate(href(teamId, 'playbook', [id]))
  const create = async (map?: string) => {
    const m = map ?? team.map_pool[0]?.map ?? 'haven'
    try {
      const b = await createBoard({ team_id: teamId, title: `${mapName(m)} idea`, map: m })
      setBoards((cur) => [{ ...b, items: 0, evidence: 0 }, ...(cur ?? []).map((x) => ({ ...x, position: x.position + 1 }))])
      open(b.id)
    } catch (e) {
      fail(e as Error)
    }
  }
  const duplicate = async (id: string) => {
    try {
      const b = await duplicateBoard(id)
      setBoards(await listBoards(teamId))
      open(b.id)
    } catch (e) {
      fail(e as Error)
    }
  }
  const remove = async (id: string) => {
    try {
      await deleteBoard(id)
      const rest = (boards ?? []).filter((b) => b.id !== id)
      setBoards(rest)
      if (id === boardId) navigate(rest[0] ? href(teamId, 'playbook', [rest[0].id]) : href(teamId, 'playbook'), true)
    } catch (e) {
      fail(e as Error)
    }
  }
  const move = async (id: string, by: -1 | 1) => {
    const ids = (boards ?? []).map((b) => b.id)
    const i = ids.indexOf(id)
    const j = i + by
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    try {
      setBoards(await reorderBoards(teamId, ids))
    } catch (e) {
      fail(e as Error)
    }
  }

  const current = boards?.find((b) => b.id === boardId)
  return (
    <>
      <div className="page-head pb-head">
        <div>
          <div className="eyebrow">Playbook · vs {team.team.name}</div>
          <h1>Your counter-strats</h1>
        </div>
        <div className="pb-head-actions">
          {!!boards?.length && (
            <a className="primary ghost" href={href(teamId, 'playbook', ['print'])}>
              Export playbook
            </a>
          )}
          <button className="primary" onClick={() => create(current?.map)}>
            + New board
          </button>
        </div>
      </div>
      {error && <div className="upload-msg bad pb-error">{error}</div>}

      {boards === undefined ? (
        <p className="lede">Loading boards…</p>
      ) : boards.length === 0 ? (
        <FirstBoard team={team} onCreate={create} />
      ) : (
        <div className="pb-layout">
          <BoardList boards={boards} active={boardId} teamId={teamId} onDuplicate={duplicate} onDelete={remove} onMove={move} />
          {boardId ? (
            <BoardEditor key={boardId} boardId={boardId} team={team} onSaved={onSaved} />
          ) : (
            <p className="lede">Pick a board on the left.</p>
          )}
        </div>
      )}
    </>
  )
}

function BoardList({
  boards,
  active,
  teamId,
  onDuplicate,
  onDelete,
  onMove,
}: {
  boards: BoardListItem[]
  active?: string
  teamId: string
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onMove: (id: string, by: -1 | 1) => void
}) {
  const [q, setQ] = useState('')
  const [map, setMap] = useState('')
  const [side, setSide] = useState<BoardSide | ''>('')
  const [status, setStatus] = useState<BoardStatus | ''>('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const maps = useMemo(() => [...new Set(boards.map((b) => b.map))].sort(), [boards])
  const filtered = boards.filter(
    (b) =>
      (!q || `${b.title} ${b.notes}`.toLowerCase().includes(q.toLowerCase())) &&
      (!map || b.map === map) &&
      (!side || b.side === side) &&
      (!status || b.status === status),
  )
  const filtering = !!(q || map || side || status)
  return (
    <div className="card pb-list">
      <input className="search pb-search" aria-label="Search boards and notes" placeholder="Search boards and notes" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pb-list-filters">
        <Dropdown size="sm" aria-label="Map" value={map} onChange={setMap} options={[{ value: '', label: 'All maps' }, ...maps.map((m) => ({ value: m, label: mapName(m) }))]} />
        <Dropdown<BoardSide | ''>
          size="sm"
          aria-label="Side"
          value={side}
          onChange={setSide}
          options={[{ value: '', label: 'Any side' }, ...(Object.keys(SIDE_LABEL) as BoardSide[]).map((s) => ({ value: s, label: SIDE_LABEL[s] }))]}
        />
        <Dropdown<BoardStatus | ''>
          size="sm"
          aria-label="Status"
          value={status}
          onChange={setStatus}
          options={[{ value: '', label: 'Any status' }, ...(Object.keys(STATUS_LABEL) as BoardStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))]}
        />
      </div>
      <div className="filter-label pb-list-count">
        {(filtering ? ofText(filtered.length, boards.length, 'board') : plural(boards.length, 'board')).toUpperCase()}
      </div>
      {filtered.map((b, i) => (
        <div key={b.id} className={b.id === active ? 'pb-row on' : 'pb-row'}>
          {confirming === b.id ? (
            <div className="pb-confirm">
              Delete “{b.title}”? Its drawing and data cards go too.
              <div>
                <button className="pb-del" onClick={() => (setConfirming(null), onDelete(b.id))}>
                  Delete
                </button>
                <button className="pb-row-btn" onClick={() => setConfirming(null)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <>
              <a className="pb-row-main" href={href(teamId, 'playbook', [b.id])}>
                <span className="pb-row-title" title={b.title}>
                  {b.title || 'Untitled'}
                </span>
                <span className="pb-row-meta">
                  {mapName(b.map)} · {SIDE_LABEL[b.side]}
                  {b.round_type !== 'any' && ` · ${ROUND_LABEL[b.round_type]}`}
                </span>
                <span className="pb-row-meta">
                  <span className={`pb-status st-${b.status}`}>{STATUS_LABEL[b.status]}</span> {plural(b.evidence, 'data card')} · {shortDate(b.updated_at)}
                </span>
              </a>
              {b.id === active && (
                <div className="pb-row-actions">
                  {!filtering && (
                    <>
                      <button onClick={() => onMove(b.id, -1)} disabled={i === 0} title="Move up the list" aria-label="Move up">
                        ↑
                      </button>
                      <button onClick={() => onMove(b.id, 1)} disabled={i === filtered.length - 1} title="Move down the list" aria-label="Move down">
                        ↓
                      </button>
                    </>
                  )}
                  <button onClick={() => onDuplicate(b.id)} title="Make a copy of this board">
                    Duplicate
                  </button>
                  <button className="danger" onClick={() => setConfirming(b.id)} title="Delete this board">
                    Delete
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {filtered.length === 0 && <p className="dim small">No board matches.</p>}
    </div>
  )
}

/** No boards yet: start one on a map they play (most played first), or from a stat with + Playbook. */
function FirstBoard({ team, onCreate }: { team: TeamFile; onCreate: (map: string) => void }) {
  const pool = team.map_pool.filter((m) => MAPS[m.map]).slice(0, 4)
  return (
    <div className="card pb-first">
      <h3>No boards against {team.team.name} yet</h3>
      {pool.length > 0 ? (
        <>
          <p>Start one on a map they play:</p>
          <div className="pb-first-maps">
            {pool.map((m) => (
              <button key={m.map} type="button" className="pb-map-card" onClick={() => onCreate(m.map)}>
                <span className="pb-map-img" style={{ backgroundImage: `url(${MAPS[m.map].thumb})` }} />
                <span className="pb-map-text">
                  <b>{mapName(m.map)}</b>
                  <small>{plural(m.played, 'map')} played</small>
                </span>
              </button>
            ))}
          </div>
          <p className="dim">
            Or press <b>+ Playbook</b> next to any stat to start a board from it.
          </p>
        </>
      ) : (
        <p>
          Start one with <b>+ New board</b>, or press <b>+ Playbook</b> next to any stat.
        </p>
      )}
    </div>
  )
}
