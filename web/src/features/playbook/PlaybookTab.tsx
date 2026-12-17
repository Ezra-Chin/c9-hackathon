// Playbook tab (#/team/{id}/playbook[/{board}]): the coach's OWN counter-strategy boards against this team.
// Recon doesn't invent the strategy: it gives the coach a drawing board on the real minimap, keeps their boards
// (pipeline/out/playbook.duckdb, on this computer), and puts Recon's numbers next to them as evidence + data layers.
//
//   [ board list: search, filters, new ]  [ board editor (BoardEditor.tsx) ]
//   #/team/{id}/playbook/print = every board as a printable page (PrintPlaybook.tsx)

import { useCallback, useEffect, useMemo, useState } from 'react'
import { mapName, shortDate, type TeamFile } from '../../lib/data'
import { href, navigate } from '../../lib/state'
import { Empty } from '../../components/ui'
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
          <p className="lede">
            Draw your own plans against {team.team.name} on the real minimap and pin Recon's numbers next to them. Recon doesn't make up the
            strategy: the ideas are yours, the evidence is theirs. Saved on this computer only.
          </p>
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
        <Empty title={`No boards against ${team.team.name} yet`}>
          A board is one idea on one map: drop agents and utility, draw the routes, write the plan and the checklist for practice. Start one with{' '}
          <b>+ New board</b>, or press <b>+ Playbook</b> on any habit card, utility map, weapon map, first contact map or Match Viewer round to start
          from the data.
        </Empty>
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
      <input className="search pb-search" placeholder="Search boards and notes" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pb-list-filters">
        <select value={map} onChange={(e) => setMap(e.target.value)} aria-label="Map">
          <option value="">All maps</option>
          {maps.map((m) => (
            <option key={m} value={m}>
              {mapName(m)}
            </option>
          ))}
        </select>
        <select value={side} onChange={(e) => setSide(e.target.value as BoardSide | '')} aria-label="Side">
          <option value="">Any side</option>
          {(Object.keys(SIDE_LABEL) as BoardSide[]).map((s) => (
            <option key={s} value={s}>
              {SIDE_LABEL[s]}
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as BoardStatus | '')} aria-label="Status">
          <option value="">Any status</option>
          {(Object.keys(STATUS_LABEL) as BoardStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="filter-label pb-list-count">
        {filtering ? `${filtered.length} OF ${boards.length} BOARDS` : `${boards.length} ${boards.length === 1 ? 'BOARD' : 'BOARDS'}`}
      </div>
      {filtered.map((b) => (
        <div key={b.id} className={b.id === active ? 'pb-row on' : 'pb-row'}>
          {confirming === b.id ? (
            <div className="pb-confirm">
              Delete “{b.title}”? Its drawing and evidence go too.
              <div>
                <button className="pb-del" onClick={() => (setConfirming(null), onDelete(b.id))}>
                  Delete
                </button>
                <button className="mv-mini" onClick={() => setConfirming(null)}>
                  keep it
                </button>
              </div>
            </div>
          ) : (
            <>
              <a className="pb-row-main" href={href(teamId, 'playbook', [b.id])}>
                <span className="pb-row-title">{b.title || 'Untitled'}</span>
                <span className="pb-row-meta">
                  {mapName(b.map)} · {SIDE_LABEL[b.side]}
                  {b.round_type !== 'any' && ` · ${ROUND_LABEL[b.round_type]}`}
                </span>
                <span className="pb-row-meta">
                  <span className={`pb-status st-${b.status}`}>{STATUS_LABEL[b.status]}</span> {b.evidence} evidence · {shortDate(b.updated_at)}
                </span>
              </a>
              <div className="pb-row-actions">
                {!filtering && (
                  <>
                    <button onClick={() => onMove(b.id, -1)} title="Move up" aria-label="Move up">
                      ↑
                    </button>
                    <button onClick={() => onMove(b.id, 1)} title="Move down" aria-label="Move down">
                      ↓
                    </button>
                  </>
                )}
                <button onClick={() => onDuplicate(b.id)} title="Duplicate" aria-label="Duplicate">
                  ⧉
                </button>
                <button className="danger" onClick={() => setConfirming(b.id)} title="Delete" aria-label="Delete">
                  ×
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      {filtered.length === 0 && <p className="dim small">No board matches.</p>}
    </div>
  )
}
