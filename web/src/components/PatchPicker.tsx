// Patch selector next to the team name: "Patches: All ▾" opens a list of the patches this team played,
// grouped by big patch (10.x, 11.x, ...), with a checkbox per patch and per group. Writes ?patches= to the URL.

import { useEffect, useRef, useState } from 'react'
import { byMajor, majorLabel, patchesParam, patchLabel, type PatchInfo, type PatchSel } from '../lib/patch'
import { navigate } from '../lib/state'

export function PatchPicker({ available, sel, label }: { available: PatchInfo[]; sel: PatchSel; label: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const total = available.reduce((n, p) => n + p.maps, 0)
  if (available.length === 0) return null // team file from before patches were added
  // a team with a single patch still gets the menu (one option), so the page looks the same for every team

  const has = (p: string) => !sel || sel.has(p)
  const apply = (next: Set<string> | null) => {
    const [path, query = ''] = window.location.hash.split('?')
    const q = new URLSearchParams(query)
    const v = patchesParam(next, available)
    if (v) q.set('patches', v)
    else q.delete('patches')
    const qs = q.toString().replace(/%2C/g, ',')
    navigate(`${path}${qs ? `?${qs}` : ''}`)
  }
  const toggle = (patches: string[], on: boolean) => {
    const next = new Set(sel ?? available.map((p) => p.patch))
    for (const p of patches) if (on) next.add(p)
    else next.delete(p)
    apply(next)
  }
  const groups = byMajor(available)

  return (
    <div className="patch-picker" ref={box}>
      <button className={sel ? 'patch-btn on' : 'patch-btn'} onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="dim">Patches:</span> {label === 'All patches' ? 'All' : label} <span className="caret">▾</span>
      </button>
      {open && (
        <div className="patch-pop card">
          <div className="patch-pop-head">
            <button className={!sel ? 'on' : ''} onClick={() => apply(null)}>
              All patches <span className="seg-n">{total}</span>
            </button>
            <button onClick={() => apply(new Set())}>Clear</button>
          </div>
          {groups.map((g) => {
            const n = g.patches.filter((p) => has(p.patch)).length
            return (
              <div key={g.major} className="patch-group">
                <label className="patch-major">
                  <input
                    type="checkbox"
                    checked={n === g.patches.length}
                    ref={(el) => {
                      if (el) el.indeterminate = n > 0 && n < g.patches.length
                    }}
                    onChange={() => toggle(g.patches.map((p) => p.patch), n < g.patches.length)}
                  />
                  <b>{majorLabel(g.major)}</b>
                  <span className="dim small">
                    {g.maps} {g.maps === 1 ? 'map' : 'maps'} · {g.patches.length} {g.patches.length === 1 ? 'patch' : 'patches'}
                  </span>
                </label>
                <div className="patch-list">
                  {g.patches.map((p) => (
                    <label key={p.patch} className={has(p.patch) ? 'on' : ''}>
                      <input type="checkbox" checked={has(p.patch)} onChange={() => toggle([p.patch], !has(p.patch))} />
                      <span className="mono">{patchLabel(p.patch)}</span>
                      <span className="dim small">
                        · {p.maps} {p.maps === 1 ? 'map' : 'maps'}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )
          })}
          <div className="dim small patch-foot">Every tab counts only the maps on the ticked patches.</div>
        </div>
      )}
    </div>
  )
}
