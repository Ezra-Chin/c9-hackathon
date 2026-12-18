// The board's right-hand panel: title, status, round type, notes, checklist, and the evidence behind the idea
// (each with its stat, sample size, an Open link back to the exact Recon view, and a data-layer toggle).

import { useLayoutEffect, useRef, useState } from 'react'
import { mapName } from '../../lib/data'
import { SampleWarn } from '../../components/ui'
import { layerLabel } from './layers'
import { evidenceHeading } from './titles'
import { deleteEvidence, updateEvidence } from './api'
import { EVIDENCE_LABEL, ROUND_LABEL, STATUS_LABEL, type BoardRoundType, type BoardStatus, type BoardSummary, type Evidence } from './types'

type Meta = Pick<BoardSummary, 'title' | 'map' | 'side' | 'round_type' | 'status' | 'notes' | 'checklist' | 'layer_opacity'>

export function BoardPanel({
  meta,
  setMeta,
  evidence,
  setEvidence,
  boardMap,
  sources,
}: {
  meta: Meta
  setMeta: (m: Meta) => void
  evidence: Evidence[]
  setEvidence: (e: Evidence[]) => void
  boardMap: string
  /** where evidence for this map comes from (each tab has + Playbook buttons) */
  sources: { label: string; href: string }[]
}) {
  const [error, setError] = useState('')
  const set = <K extends keyof Meta>(k: K, v: Meta[K]) => setMeta({ ...meta, [k]: v })
  const check = meta.checklist
  const act = (p: Promise<{ evidence: Evidence[] }>) =>
    p.then(
      (b) => {
        setError('')
        setEvidence(b.evidence)
      },
      (e: Error) => setError(e.message),
    )
  const anyLayer = evidence.some((e) => e.layer && e.layer.map === boardMap)

  return (
    <aside className="pb-panel">
      <div className="card pb-panel-card">
        <TitleField value={meta.title} onChange={(v) => set('title', v)} />
        <div className="filter-label">STATUS</div>
        <div className="seg pb-status-seg">
          {(Object.keys(STATUS_LABEL) as BoardStatus[]).map((s) => (
            <button key={s} className={meta.status === s ? `on st-${s}` : ''} onClick={() => set('status', s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        <div className="filter-label">ROUND TYPE</div>
        <div className="seg">
          {(Object.keys(ROUND_LABEL) as BoardRoundType[]).map((r) => (
            <button key={r} className={meta.round_type === r ? 'on' : ''} onClick={() => set('round_type', r)}>
              {ROUND_LABEL[r]}
            </button>
          ))}
        </div>
        <div className="filter-label">NOTES</div>
        <textarea
          className="pb-notes"
          value={meta.notes}
          rows={6}
          maxLength={20000}
          placeholder={'The idea in a few lines. Markdown works: **bold**, - bullets.\ne.g. - Fake A with Sova dart, rotate B on 30s\n- Their Cypher cage is always C Long: smoke it first'}
          onChange={(e) => set('notes', e.target.value)}
        />
        <div className="filter-label">CHECKLIST · {check.filter((c) => c.done).length}/{check.length}</div>
        <div className="pb-checklist">
          {check.map((c, i) => (
            <div key={i} className={c.done ? 'pb-step done' : 'pb-step'}>
              <input type="checkbox" checked={c.done} onChange={() => set('checklist', check.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))} />
              <input value={c.text} maxLength={300} placeholder="Step" onChange={(e) => set('checklist', check.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <button className="icon-btn" onClick={() => set('checklist', check.filter((_, j) => j !== i))} aria-label="Remove step">
                ×
              </button>
            </div>
          ))}
          <button className="mv-mini pb-add-step" onClick={() => set('checklist', [...check, { text: '', done: false }])}>
            + add step
          </button>
        </div>
      </div>

      <div className="card pb-panel-card">
        <div className="pb-ev-head">
          <h3>Evidence</h3>
          <span className="dim small">{evidence.length} from Recon</span>
        </div>
        {anyLayer && (
          <label className="pb-range pb-opacity">
            Data layers
            <input type="range" min={0.1} max={1} step={0.05} value={meta.layer_opacity} onChange={(e) => set('layer_opacity', Number(e.target.value))} />
            <span className="mono small">{Math.round(meta.layer_opacity * 100)}%</span>
          </label>
        )}
        {error && <div className="upload-msg bad">{error}</div>}
        {evidence.length === 0 && (
          <p className="pb-ev-empty dim small">
            Add with <b>+ Playbook</b> from{' '}
            {sources.map((s, i) => (
              <span key={s.label}>
                {i > 0 && ' · '}
                <a href={s.href}>{s.label}</a>
              </span>
            ))}
          </p>
        )}
        {evidence.map((e) => {
          const otherMap = e.layer && e.layer.map !== boardMap
          return (
            <div key={e.id} className="pb-ev">
              <div className="pb-ev-top">
                <span className="eyebrow">{EVIDENCE_LABEL[e.type]}</span>
                <button className="icon-btn" title="Remove from this board" onClick={() => confirm(`Remove “${e.title}” from this board?`) && act(deleteEvidence(e.id))}>
                  ×
                </button>
              </div>
              <div className="pb-ev-title">{evidenceHeading(e)}</div>
              {e.stat && <div className="pb-ev-stat">{e.stat}</div>}
              <div className="dim small">
                {e.sample}
                {/^\D*\b([0-9]) (rounds?|casts?|kills?|first kills?)\b/.test(e.sample) && <> <SampleWarn>small sample</SampleWarn></>}
              </div>
              <div className="pb-ev-foot">
                {e.layer ? (
                  <label className={e.layer_on && !otherMap ? 'pb-check on' : 'pb-check'} title={otherMap ? `This is on ${mapName(e.layer.map)}; the board is on ${mapName(boardMap)}` : `Draw the ${layerLabel(e.layer)} under the drawing`}>
                    <input type="checkbox" disabled={!!otherMap} checked={e.layer_on && !otherMap} onChange={() => act(updateEvidence(e.id, { layer_on: !e.layer_on }))} />
                    {otherMap ? `layer: on ${mapName(e.layer.map)}` : 'Show on map'}
                  </label>
                ) : (
                  <span className="dim small">no map layer</span>
                )}
                <a href={e.route} className="pb-open">
                  Open →
                </a>
              </div>
            </div>
          )
        })}
      </div>
    </aside>
  )
}

/** The board title: wraps onto as many lines as it needs (one line of text, Enter just leaves the field). */
function TitleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [value])
  return (
    <textarea
      ref={ref}
      className="pb-title"
      rows={1}
      value={value}
      maxLength={120}
      placeholder="Board title"
      title={value}
      aria-label="Board title"
      onChange={(e) => onChange(e.target.value.replace(/\s*\n+\s*/g, ' '))}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
    />
  )
}
