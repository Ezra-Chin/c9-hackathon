// "⬆ Upload match": a coach adds a new GRID match (events file + optional ability supplement). The local API
// (POST /api/upload) checks it with the same validation as `make db`, loads it into the DuckDB database and answers
// with a report; then refreshData() reloads the team list so the new match, team or patch shows up straight away.

import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { mapName, refreshData } from '../lib/data'
import { addStoredTeam, href } from '../lib/state'
import { plural } from '../lib/text'

interface ReportTeam {
  id: string
  name: string
  new: boolean
  usable: boolean
}
interface ReportMap {
  game: number | null
  map: string | null
  patch: string | null
  valid: boolean
  reasons: string[]
  warnings: string[]
  rounds: number
  score: number[]
  team_ids: string[]
}
interface UploadReport {
  series_id: string
  replaced: boolean
  event: string
  tournament: string
  has_supplement: boolean
  teams: ReportTeam[]
  maps: ReportMap[]
  maps_loaded: number
  maps_skipped: number
  rounds: number
  patches: string[]
  seconds: number
}
interface Exists {
  series_id: string
  tournament: string
  loaded_at: string | null
  teams: string[]
}

type State =
  | { kind: 'pick' }
  | { kind: 'sending'; pct: number }
  | { kind: 'exists'; exists: Exists }
  | { kind: 'error'; message: string }
  | { kind: 'done'; report: UploadReport }

/** POST the files with progress (fetch can't report upload progress). */
function send(events: File, supplement: File | null, replace: boolean, onPct: (p: number) => void) {
  return new Promise<{ status: number; body: Record<string, unknown> | null }>((resolve) => {
    const form = new FormData()
    form.append('events', events)
    if (supplement) form.append('supplement', supplement)
    form.append('replace', replace ? 'true' : 'false')
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${import.meta.env.BASE_URL}api/upload`)
    xhr.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((100 * e.loaded) / e.total))
    xhr.onload = () => {
      let body = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        /* not JSON (e.g. the dev server's own error page) */
      }
      resolve({ status: xhr.status, body })
    }
    xhr.onerror = () => resolve({ status: 0, body: null })
    xhr.send(form)
  })
}

export function UploadModal({ onClose }: { onClose: () => void }) {
  const [events, setEvents] = useState<File | null>(null)
  const [supplement, setSupplement] = useState<File | null>(null)
  const [state, setState] = useState<State>({ kind: 'pick' })
  const first = useRef<HTMLInputElement>(null)
  const busy = state.kind === 'sending'

  useEffect(() => {
    first.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])

  const upload = async (replace: boolean) => {
    if (!events) return
    setState({ kind: 'sending', pct: 0 })
    const { status, body } = await send(events, supplement, replace, (pct) => setState({ kind: 'sending', pct }))
    if (status === 200 && body) {
      await refreshData() // new team list, every page worked out again from the new data
      setState({ kind: 'done', report: body as unknown as UploadReport })
    } else if (status === 409 && body?.exists) {
      setState({ kind: 'exists', exists: body.exists as Exists })
    } else if (status === 0) {
      setState({ kind: 'error', message: "Recon's local API isn't answering. Is Recon still running (make dev)?" })
    } else {
      setState({ kind: 'error', message: (body?.error as string) ?? `The upload failed (HTTP ${status}).` })
    }
  }

  // Portal to <body>: the sidebar is sticky (its own stacking layer), so a modal inside it would sit under the page.
  return createPortal(
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal card upload-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{state.kind === 'done' ? 'Match loaded' : 'Upload a match'}</h2>
          <button className="icon-btn" onClick={onClose} disabled={busy} aria-label="Close">
            ×
          </button>
        </div>

        {state.kind === 'done' ? (
          <Report report={state.report} onClose={onClose} />
        ) : (
          <>
            <p className="modal-sub">Adds one GRID match to the database on this computer.</p>
            <DropZone
              label="EVENTS FILE"
              hint="events_<id>_grid.jsonl.zst"
              file={events}
              disabled={busy}
              inputRef={first}
              onFile={(f) => {
                setEvents(f)
                setState({ kind: 'pick' })
              }}
            />
            <DropZone
              label="ABILITY SUPPLEMENT (optional, for the Utility tab)"
              hint="<id>.jsonl.zst"
              file={supplement}
              disabled={busy}
              onFile={(f) => {
                setSupplement(f)
                setState({ kind: 'pick' })
              }}
            />

            {state.kind === 'exists' && (
              <div className="upload-msg warn">
                <b>Match {state.exists.series_id} is already loaded</b> ({state.exists.teams.join(' vs ')}, {state.exists.tournament}). Replace it with
                these files?
                <div className="upload-actions">
                  <button className="primary" onClick={() => upload(true)}>
                    Replace it
                  </button>
                  <button className="primary ghost" onClick={onClose}>
                    Keep the old one
                  </button>
                </div>
              </div>
            )}
            {state.kind === 'error' && (
              <div className="upload-msg bad">
                <b>Not loaded.</b> {state.message}
              </div>
            )}

            {state.kind !== 'exists' && (
              <div className="upload-actions">
                <button className="primary" disabled={!events || busy} onClick={() => upload(false)}>
                  {state.kind === 'sending' ? (state.pct < 100 ? `Sending… ${state.pct}%` : 'Checking and loading…') : 'Upload and check'}
                </button>
                {state.kind === 'sending' && <span className="dim small">big matches take a few seconds</span>}
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}

const ACCEPT = ['.zst', '.jsonl', '.json']
const sizeText = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`)

/** One file slot: drop a file on it, or click / Enter to browse. Checks the extension (a drop skips the picker's filter). */
function DropZone({
  label,
  hint,
  file,
  disabled,
  inputRef,
  onFile,
}: {
  label: string
  hint: string
  file: File | null
  disabled: boolean
  inputRef?: RefObject<HTMLInputElement | null>
  onFile: (f: File | null) => void
}) {
  const [over, setOver] = useState(false)
  const [wrong, setWrong] = useState('')
  const take = (f: File | undefined) => {
    if (!f) return
    if (!ACCEPT.some((ext) => f.name.toLowerCase().endsWith(ext))) {
      setWrong(`${f.name} isn't a GRID file (.jsonl.zst or .jsonl)`)
      return
    }
    setWrong('')
    onFile(f)
  }
  const cls = ['drop-zone', over && 'over', file && 'has-file', wrong && 'wrong', disabled && 'off'].filter(Boolean).join(' ')
  return (
    <div className="upload-field">
      <span className="filter-label">{label}</span>
      <label
        className={cls}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          if (!disabled) take(e.dataTransfer.files[0])
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT.join(',')}
          disabled={disabled}
          onChange={(e) => {
            take(e.target.files?.[0])
            e.target.value = '' // picking the same file again still fires
          }}
        />
        {file ? (
          <>
            <span className="drop-file mono">{file.name}</span>
            <span className="dim small">{sizeText(file.size)}</span>
            <span className="drop-browse">Change</span>
            <button
              type="button"
              className="drop-clear"
              aria-label={`Remove ${file.name}`}
              title="Remove"
              disabled={disabled}
              onClick={(e) => {
                e.preventDefault()
                onFile(null)
              }}
            >
              ×
            </button>
          </>
        ) : (
          <>
            <UploadGlyph />
            <span>
              Drop file or <span className="drop-browse">browse</span>
            </span>
            <code className="drop-hint">{hint}</code>
          </>
        )}
      </label>
      {wrong && <span className="bad-text small">{wrong}</span>}
    </div>
  )
}

const UploadGlyph = () => (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M8 10.5V2.5M4.5 6 8 2.5 11.5 6M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" />
  </svg>
)

function Report({ report: r, onClose }: { report: UploadReport; onClose: () => void }) {
  const usable = r.teams.filter((t) => t.usable)
  const name = (id: string) => r.teams.find((t) => t.id === id)?.name ?? id
  const open = (id: string) => {
    addStoredTeam(id)
    onClose()
  }
  const linkTeam = usable[0]?.id
  return (
    <div className="upload-report">
      <p className="modal-sub">
        {r.replaced ? 'Replaced' : 'Added'} match <b className="mono">{r.series_id}</b> · {r.tournament || r.event || 'unknown event'} ·{' '}
        {r.maps_loaded} of {plural(r.maps.length, 'map')} used · {plural(r.rounds, 'round')} · patch {r.patches.length ? r.patches.join(', ') : 'unknown'}
        {r.has_supplement ? ' · with ability data' : ' · no ability supplement (Utility tab not updated)'} · {r.seconds}s
      </p>

      <div className="filter-label">TEAMS</div>
      <div className="upload-teams">
        {r.teams.map((t) =>
          t.usable ? (
            <a key={t.id} className="pick-row" href={href(t.id)} onClick={() => open(t.id)}>
              <span className="team-text">
                <span className="team-name">
                  {t.name} {t.new && <span className="new-badge">NEW TEAM</span>}
                </span>
                <span className="team-meta">team {t.id}</span>
              </span>
              <span className="pick-state">Open →</span>
            </a>
          ) : (
            <div key={t.id} className="pick-row off">
              <span className="team-text">
                <span className="team-name">{t.name}</span>
                <span className="team-meta">no usable map, so not in the team list</span>
              </span>
            </div>
          ),
        )}
      </div>

      <div className="filter-label">MAPS</div>
      <div className="upload-maps">
        {r.maps.map((m, i) => (
          <div key={i} className={m.valid ? 'upload-map ok' : 'upload-map skip'}>
            <span className="mono">Map {m.game ?? '?'}</span>
            <b>{m.map ? mapName(m.map) : 'unknown map'}</b>
            <span className="mono">
              {m.team_ids.length === 2 && m.score.length === 2 ? `${name(m.team_ids[0])} ${m.score[0]}–${m.score[1]} ${name(m.team_ids[1])}` : ''}
            </span>
            {m.valid ? (
              <span>
                ✓ loaded · {plural(m.rounds, 'round')} · patch {m.patch ?? '?'}
                {m.warnings.length > 0 && <span className="dim"> ({m.warnings.join('; ')})</span>}
                {linkTeam && m.game && (
                  <>
                    {' '}
                    ·{' '}
                    <a href={href(linkTeam, 'matches', [r.series_id, m.game])} onClick={() => open(linkTeam)}>
                      replay
                    </a>
                  </>
                )}
              </span>
            ) : (
              <span className="bad-text">✗ skipped: {m.reasons.join('; ')}</span>
            )}
          </div>
        ))}
      </div>
      {r.maps_loaded === 0 && (
        <div className="upload-msg warn">No map passed validation, so this match doesn't change any numbers (it is stored, flagged, for inspection).</div>
      )}
      <div className="upload-actions">
        <button className="primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}
