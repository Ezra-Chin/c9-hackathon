// Left sidebar: the coach's "My teams" list and the "+ Add team" picker.
// Collapsible to a narrow icon rail (team badges + icons, names as tooltips); the choice is kept in localStorage.

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TEAMS, teamById, type TeamSummary } from '../lib/data'
import { useUpload } from '../lib/upload'
import { plural } from '../lib/text'
import { LegalFooter } from '../features/legal/Legal'

interface Props {
  collapsed: boolean
  onToggle: () => void
  myTeams: string[]
  activeId: string | null
  onOpen: (id: string) => void
  onAdd: (id: string) => void
  onRemove: (id: string) => void
  /** replay the guided tour */
  onTour: () => void
}

export function Sidebar({ collapsed, onToggle, myTeams, activeId, onOpen, onAdd, onRemove, onTour }: Props) {
  const [picking, setPicking] = useState(false)
  const upload = useUpload()
  const teams = myTeams.map(teamById).filter((t): t is TeamSummary => !!t)
  // names/labels become hover tooltips only when the text is hidden
  const tip = (text: string) => (collapsed ? text : undefined)

  return (
    <aside className={collapsed ? 'sidebar collapsed' : 'sidebar'} aria-label="My teams">
      <div className="brand">
        <img src="/favicon.svg" alt="" />
        <span className="brand-name">RECON</span>
        <button
          className="sidebar-toggle"
          data-tour="sidebar-toggle"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <ChevronIcon />
        </button>
      </div>

      <div className="nav-label">MY TEAMS</div>
      {teams.length === 0 && <div className="empty-teams">No teams yet. Add one to start scouting.</div>}
      {teams.map((t) => (
        <div key={t.id} className={t.id === activeId ? 'team-item active' : 'team-item'}>
          <button
            className="team-open"
            onClick={() => onOpen(t.id)}
            title={`${t.name} · ${plural(t.maps, 'map')} · ${t.league}`}
            aria-label={collapsed ? t.name : undefined}
            aria-current={t.id === activeId ? 'page' : undefined}
          >
            <span className="team-badge">{initials(t.name)}</span>
            <span className="team-text">
              <span className="team-name">{t.name}</span>
              <span className="team-meta">
                {plural(t.maps, 'map')} · {t.league}
              </span>
            </span>
          </button>
          <button className="team-remove" title={`Remove ${t.name} from my teams`} aria-label={`Remove ${t.name} from my teams`} onClick={() => onRemove(t.id)}>
            ×
          </button>
        </div>
      ))}
      <button className="add-team" data-tour="add-team" onClick={() => setPicking(true)} title={tip('Add team')} aria-label={collapsed ? 'Add team' : undefined}>
        <PlusIcon />
        <span className="side-label">Add team</span>
      </button>

      <button
        className="add-team upload-btn"
        data-tour="upload"
        onClick={upload}
        title={collapsed ? 'Upload match' : 'Add a new GRID match file to the local database'}
        aria-label={collapsed ? 'Upload match' : undefined}
      >
        <UploadIcon />
        <span className="side-label">Upload match</span>
      </button>

      <button className="tour-btn" data-tour="replay" onClick={onTour} title={collapsed ? 'Tour' : 'Replay the quick tour'} aria-label={collapsed ? 'Tour' : undefined}>
        <HelpIcon />
        <span className="side-label">Tour</span>
      </button>
      <LegalFooter />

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
        {results.length ? (
          <div className="modal-sub">
            {results.length === TEAMS.length ? plural(TEAMS.length, 'team') : `${results.length} of ${plural(TEAMS.length, 'team')}`} · most maps first
          </div>
        ) : (
          <div className="pick-empty">No team matches “{q.trim()}”</div>
        )}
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
                  {plural(t.maps, 'map')}
                  <span className="dim">{plural(t.series, 'match')}</span>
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

// Small inline icons (no icon library in the project); they inherit the text colour.
const iconProps = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  className: 'side-icon',
}
const ChevronIcon = () => (
  <svg {...iconProps}>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </svg>
)
const PlusIcon = () => (
  <svg {...iconProps}>
    <path d="M8 3v10M3 8h10" />
  </svg>
)
const HelpIcon = () => (
  <svg {...iconProps}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.6c-.5.2-.8.6-.8 1.1v.3" />
    <path d="M8 11.4v.1" />
  </svg>
)
const UploadIcon = () => (
  <svg {...iconProps}>
    <path d="M8 10.5V2.5M4.5 6 8 2.5 11.5 6M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
  </svg>
)

/** "Cloud9 GC" -> "CG", "Sentinels" -> "SE": a short badge for team lists. */
function initials(name: string) {
  const words = name.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean)
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return words.map((w) => w[0]).join('').slice(0, 3).toUpperCase()
}
