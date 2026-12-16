// Left sidebar: the coach's "My teams" list and the "+ Add team" picker.

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TEAMS, teamById, type TeamSummary } from '../lib/data'
import { useUpload } from '../lib/upload'

interface Props {
  myTeams: string[]
  activeId: string | null
  onOpen: (id: string) => void
  onAdd: (id: string) => void
  onRemove: (id: string) => void
}

export function Sidebar({ myTeams, activeId, onOpen, onAdd, onRemove }: Props) {
  const [picking, setPicking] = useState(false)
  const upload = useUpload()
  const teams = myTeams.map(teamById).filter((t): t is TeamSummary => !!t)
  const totalMaps = TEAMS.reduce((n, t) => n + t.maps, 0) / 2 // every map has two teams

  return (
    <aside className="sidebar">
      <div className="brand">
        <img src="/favicon.svg" alt="" /> RECON
      </div>

      <div className="nav-label">MY TEAMS</div>
      {teams.length === 0 && <div className="empty-teams">No teams yet. Add one to start scouting.</div>}
      {teams.map((t) => (
        <div key={t.id} className={t.id === activeId ? 'team-item active' : 'team-item'}>
          <button className="team-open" onClick={() => onOpen(t.id)}>
            <span className="team-badge">{initials(t.name)}</span>
            <span className="team-text">
              <span className="team-name">{t.name}</span>
              <span className="team-meta">
                {t.league} · {t.maps} maps
              </span>
            </span>
          </button>
          <button className="team-remove" title={`Remove ${t.name} from my teams`} onClick={() => onRemove(t.id)}>
            ×
          </button>
        </div>
      ))}
      <button className="add-team" onClick={() => setPicking(true)}>
        + Add team
      </button>

      <button className="add-team upload-btn" onClick={upload} title="Add a new GRID match file to the local database">
        ⬆ Upload match
      </button>

      <div className="dataset">
        <div className="filter-label">DATA SET</div>
        {TEAMS.length} teams · {Math.round(totalMaps).toLocaleString()} validated maps
        <div className="dim">VCT Americas, Masters and Game Changers, 2025–2026, plus any match you upload. Source: GRID, read live from the local database.</div>
      </div>

      {picking && (
        <AddTeamModal
          myTeams={myTeams}
          onPick={(id) => {
            onAdd(id)
            onOpen(id)
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </aside>
  )
}

/** Searchable list of every team in the data (name, earlier names, league, region). */
function AddTeamModal({
  myTeams,
  onPick,
  onClose,
}: {
  myTeams: string[]
  onPick: (id: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return TEAMS.filter((t) => {
      const hay = [t.name, ...t.other_names, t.league, t.region].join(' ').toLowerCase()
      return words.every((w) => hay.includes(w))
    }).sort((a, b) => b.maps - a.maps)
  }, [q])

  // Portal to <body>: the sidebar is sticky (its own stacking layer), so a modal
  // rendered inside it would sit underneath the main page content.
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Add a team</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <input
          ref={input}
          className="search"
          placeholder="Search by team, league or region (e.g. Sentinels, Game Changers BR)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && results[0] && onPick(results[0].id)}
        />
        <div className="modal-sub">
          {results.length} of {TEAMS.length} teams · sorted by maps in the data
        </div>
        <div className="team-list">
          {results.map((t) => {
            const added = myTeams.includes(t.id)
            return (
              <button key={t.id} className="pick-row" onClick={() => onPick(t.id)}>
                <span className="team-badge">{initials(t.name)}</span>
                <span className="team-text">
                  <span className="team-name">
                    {t.name}
                    {t.other_names.length > 0 && <span className="aka"> (also {t.other_names.join(', ')})</span>}
                  </span>
                  <span className="team-meta">
                    {t.league} · {t.region}
                  </span>
                </span>
                <span className="pick-maps">
                  {t.maps} maps
                  <span className="dim">{t.series} series</span>
                </span>
                <span className={added ? 'pick-state added' : 'pick-state'}>{added ? 'Added' : 'Add'}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** "Cloud9 GC" -> "CG", "Sentinels" -> "SE": a short badge for team lists. */
function initials(name: string) {
  const words = name.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean)
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return words.map((w) => w[0]).join('').slice(0, 3).toUpperCase()
}
