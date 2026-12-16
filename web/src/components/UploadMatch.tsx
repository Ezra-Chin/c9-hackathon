// "⬆ Upload match": a coach adds a new GRID match (events file + optional ability supplement). The local API
// (POST /api/upload) checks it with the same validation as `make db`, loads it into the DuckDB database and answers
// with a report; then refreshData() reloads the team list so the new match, team or patch shows up straight away.

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { mapName, refreshData } from '../lib/data'
import { addStoredTeam, href } from '../lib/state'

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
            <p className="modal-sub">
              One match = one GRID series. Recon checks every map the same way as the starter data (see the README: what counts as a match), adds it
              to the database on this computer and updates every page. Nothing is sent online.
            </p>
            <label className="upload-field">
              <span className="filter-label">EVENTS FILE (required)</span>
              <input
                ref={first}
                type="file"
                accept=".zst,.jsonl,.json"
                disabled={busy}
                onChange={(e) => {
                  setEvents(e.target.files?.[0] ?? null)
                  setState({ kind: 'pick' })
                }}
              />
              <span className="dim small">
                <code>events_&lt;series id&gt;_grid.jsonl.zst</code> from GRID (or the same file unzipped, <code>.jsonl</code>)
              </span>
            </label>
            <label className="upload-field">
              <span className="filter-label">ABILITY SUPPLEMENT (optional)</span>
              <input
                type="file"
                accept=".zst,.jsonl,.json"
                disabled={busy}
                onChange={(e) => {
                  setSupplement(e.target.files?.[0] ?? null)
                  setState({ kind: 'pick' })
                }}
              />
              <span className="dim small">
                <code>&lt;series id&gt;.jsonl.zst</code>: where each ability was used from. Without it the match still counts everywhere except the
                Utility tab.
              </span>
            </label>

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
        {r.maps_loaded} of {r.maps.length} maps used · {r.rounds} rounds · patch {r.patches.length ? r.patches.join(', ') : 'unknown'}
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
                ✓ loaded · {m.rounds} rounds · patch {m.patch ?? '?'}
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
