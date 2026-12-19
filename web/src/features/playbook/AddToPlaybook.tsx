// "+ Playbook": a small button on Recon's views (Overview habit cards, Utility, Weapons, a map's first contact maps,
// a Match Viewer round). It opens a picker to put what the coach is looking at on one of their boards for this team
// (or a new board), as evidence: the stat + sample size as shown right now, and the view's route so "Open" on the
// board comes back to exactly this view with its filters. If the view has a map layer it is switched on straight away.

import { useEffect, useState, type MouseEvent } from 'react'
import { Dropdown } from '../../components/Dropdown'
import { createPortal } from 'react-dom'
import { loadTeam, mapName, teamById, type TeamFile } from '../../lib/data'
import { href } from '../../lib/state'
import { plural } from '../../lib/text'
import { addEvidence, createBoard, listBoards } from './api'
import './playbook.css'
import { boardMaps } from './boardMaps'
import { boardTitleFor, evidenceHeading } from './titles'
import { EVIDENCE_LABEL, SIDE_LABEL, STATUS_LABEL, type Board, type BoardListItem, type EvidenceIn } from './types'

export function AddToPlaybook({ teamId, map, evidence, className = '' }: { teamId: string; map?: string; evidence: EvidenceIn; className?: string }) {
  const [open, setOpen] = useState(false)
  const click = (e: MouseEvent) => {
    // the button sits on cards that are links: don't follow them
    e.preventDefault()
    e.stopPropagation()
    setOpen(true)
  }
  return (
    <>
      <button className={`pb-add-btn ${className}`} onClick={click} title="Put this on one of your counter-strat boards, with its numbers and a link back here">
        + Playbook
      </button>
      {open && <Picker teamId={teamId} map={map} evidence={evidence} onClose={() => setOpen(false)} />}
    </>
  )
}

function Picker({ teamId, map, evidence, onClose }: { teamId: string; map?: string; evidence: EvidenceIn; onClose: () => void }) {
  const [boards, setBoards] = useState<BoardListItem[] | undefined>(undefined)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Board | null>(null)
  const [teamFile, setTeamFile] = useState<TeamFile | null>(null)
  const maps = boardMaps(teamFile)
  // the stat's own map; else (an all-maps habit) the team's most played map once the team file is in
  const ownMap = map ?? evidence.layer?.map
  const [pickedMap, setNewMap] = useState<string | null>(null)
  const newMap = pickedMap ?? ownMap ?? maps[0] ?? 'haven'
  const [title, setTitle] = useState(() => boardTitleFor(evidence, map))
  const team = teamById(teamId)

  useEffect(() => {
    loadTeam(teamId).then(setTeamFile, () => setTeamFile(null))
  }, [teamId])
  useEffect(() => {
    listBoards(teamId).then(setBoards, (e: Error) => {
      setError(e.message)
      setBoards([])
    })
  }, [teamId])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const put = async (boardId: string, boardMap: string) => {
    setBusy(true)
    try {
      const layerOn = !!evidence.layer && evidence.layer.map === boardMap
      setDone(await addEvidence(boardId, { ...evidence, layer_on: layerOn }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const create = async () => {
    setBusy(true)
    try {
      const b = await createBoard({ team_id: teamId, title: title.trim() || 'New board', map: newMap })
      await put(b.id, b.map)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const here = (boards ?? []).filter((b) => !map || b.map === map)
  const other = (boards ?? []).filter((b) => map && b.map !== map)

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card pb-picker" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{done ? 'Added to your Playbook' : 'Add to Playbook'}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="pb-picker-ev">
          <span className="eyebrow">
            {EVIDENCE_LABEL[evidence.type]} · vs {team?.name ?? teamId}
          </span>
          <b>{evidenceHeading(evidence)}</b>
          {evidence.stat && <span>{evidence.stat}</span>}
          <span className="dim small">{evidence.sample}</span>
        </div>
        {error && <div className="upload-msg bad">{error}</div>}

        {done ? (
          <div className="pb-picker-done">
            <p>
              On <b>{done.title}</b> ({mapName(done.map)}), now with {plural(done.evidence.length, 'piece')} of evidence
              {evidence.layer && done.map === evidence.layer.map && ', and its data is drawn as a layer under the board'}.
            </p>
            <div className="upload-actions">
              <a className="primary" href={href(teamId, 'playbook', [done.id])} onClick={onClose}>
                Open the board →
              </a>
              <button className="primary ghost" onClick={onClose}>
                Keep scouting
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="filter-label">{map ? `YOUR BOARDS ON ${mapName(map).toUpperCase()}` : 'YOUR BOARDS'}</div>
            <div className="pb-picker-list">
              {boards === undefined && <span className="dim small">Loading…</span>}
              {boards && here.length === 0 && <span className="dim small">No board{map ? ` on ${mapName(map)}` : ''} for this team yet: make one below.</span>}
              {[...here, ...other].map((b) => (
                <button key={b.id} className={b.map === map || !map ? 'pick-row pb-pick' : 'pick-row pb-pick other'} disabled={busy} onClick={() => put(b.id, b.map)}>
                  <span className="team-text">
                    <span className="team-name" title={b.title}>
                      {b.title}
                    </span>
                    <span className="team-meta">
                      {mapName(b.map)} · {SIDE_LABEL[b.side]} · {STATUS_LABEL[b.status]} · {b.evidence} evidence
                    </span>
                  </span>
                  <span className="pick-state">Add</span>
                </button>
              ))}
            </div>
            <div className="filter-label">OR A NEW BOARD</div>
            <div className="pb-picker-new">
              <input className="search" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} aria-label="New board title" />
              <Dropdown aria-label="Map" value={newMap} onChange={setNewMap} options={maps.map((m) => ({ value: m, label: mapName(m) }))} />
              <button className="primary" disabled={busy} onClick={create}>
                Create + add
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
