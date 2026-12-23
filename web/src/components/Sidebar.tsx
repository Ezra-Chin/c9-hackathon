// Left sidebar: the coach's "My teams" list and the "+ Add team" picker.
// Collapsible to a narrow icon rail (team badges + icons, names as tooltips); the choice is kept in localStorage.

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TEAMS, teamById, type TeamSummary } from '../lib/data'
import { useUpload } from '../lib/upload'
import { ofText, plural } from '../lib/text'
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
            <TeamBadge name={t.name} />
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
        title="Upload match"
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
  const titleId = useId()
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
      <div className="modal card" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id={titleId}>Add a team</h2>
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
            {results.length === TEAMS.length ? plural(TEAMS.length, 'team') : ofText(results.length, TEAMS.length, 'team')} · most maps first
          </div>
        ) : (
          <div className="pick-empty">No team matches “{q.trim()}”</div>
        )}
        <div className="team-list">
          {results.map((t) => {
            const added = myTeams.includes(t.id)
            return (
              // one button per row: the "Add" pill is only its look, the row's name says what it does
              <button key={t.id} type="button" className="pick-row" aria-label={added ? `Open ${t.name} (added)` : `Add ${t.name}`} onClick={() => onPick(t.id)}>
                <TeamBadge name={t.name} />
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
                <span className={added ? 'pick-state added' : 'pick-state'} aria-hidden>{added ? 'Added' : 'Add'}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>,
    document.body,
  )
}

// Small inline icons (no icon library in the project); they inherit the text color.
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

/** Team badge: "Cloud9" -> C9, "Cloud9 GC" -> C9 over a small GC, "100 Thieves" -> 100T, "G2 Esports" -> G2,
 *  "Team Liquid" -> TL, "LOUD" -> LOUD, "Sentinels" -> SE. */
function TeamBadge({ name }: { name: string }) {
  const { main, sub } = teamInitials(name)
  return (
    <span className="team-badge" aria-hidden>
      {main}
      {sub && <small>{sub}</small>}
    </span>
  )
}

const FILLER = new Set(['esports', 'e-sports', 'gaming'])
/** A word's short form: digits stay ("Cloud9" -> C9, "1UP" -> 1UP), otherwise its first letter. */
const short = (w: string) => {
  const m = w.match(/^([^\d]*?)(\d+)/)
  if (!m) return w[0]
  if (m[1]) return m[1][0] + m[2]
  const rest = w.slice(m[2].length)
  return rest && rest === rest.toUpperCase() ? w.slice(0, 3) : m[2] + rest.slice(0, 1) // "1UP" -> 1UP, "2Game" -> 2G
}
function teamInitials(name: string): { main: string; sub: string } {
  let words = name.replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean)
  let sub = ''
  if (words.length > 1 && words[words.length - 1].toUpperCase() === 'GC') {
    sub = 'GC'
    words = words.slice(0, -1)
  }
  while (words.length > 1 && FILLER.has(words[words.length - 1].toLowerCase())) words = words.slice(0, -1)
  const alnum = words.map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)
  let main: string
  if (!alnum.join('').match(/\p{L}/u)) main = name.trim().slice(0, 3) // ":3", "^-^"
  else if (/^\p{Lu}{2,4}$/u.test(alnum[0]) && alnum.length > 1) main = alnum[0] // "DRX Changers" -> DRX, "SEN Otters" -> SEN
  else if (alnum.length === 1) {
    const w = alnum[0]
    main = /\d/.test(w) ? short(w) : w.length <= 4 && w === w.toUpperCase() ? w : w.slice(0, 2)
  } else {
    const s = alnum.map(short).join('')
    main = s.slice(0, /\d/.test(s) ? 4 : 3)
  }
  return { main: main.toUpperCase(), sub }
}
