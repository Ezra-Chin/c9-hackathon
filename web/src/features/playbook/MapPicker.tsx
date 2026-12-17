// Map picker for a Playbook board: a button showing the map's banner image, which opens a
// grid of map cards. Maps the scouted team actually played come first, with how often.

import { useEffect, useRef, useState } from 'react'
import { MAPS, mapName } from '../../lib/data'

interface Props {
  value: string
  maps: string[]
  /** how many times the scouted team played each map (missing = never) */
  played: Record<string, number>
  onChange: (map: string) => void
}

export function MapPicker({ value, maps, played, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  // close on outside click / Escape
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const theirs = maps.filter((m) => played[m]).sort((a, b) => played[b] - played[a])
  const others = maps.filter((m) => !played[m])
  const sub = (m: string) => (played[m] ? `They played it ${played[m]}×` : 'Not in their data')

  const card = (m: string) => (
    <button
      key={m}
      type="button"
      role="option"
      aria-selected={m === value}
      className={m === value ? 'pb-map-card on' : 'pb-map-card'}
      onClick={() => {
        onChange(m)
        setOpen(false)
      }}
    >
      <span className="pb-map-img" style={{ backgroundImage: MAPS[m]?.thumb ? `url(${MAPS[m].thumb})` : undefined }} />
      <span className="pb-map-text">
        <b>{mapName(m)}</b>
        <small>{sub(m)}</small>
      </span>
    </button>
  )

  return (
    <div className="pb-map-picker" ref={box}>
      <button
        type="button"
        className="pb-map-current"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{ backgroundImage: MAPS[value]?.thumb ? `url(${MAPS[value].thumb})` : undefined }}
      >
        <span className="pb-map-text">
          <b>{mapName(value)}</b>
          <small>{sub(value)}</small>
        </span>
        <span className="pb-map-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className="pb-map-menu" role="listbox">
          {theirs.length > 0 && <div className="pb-map-group">Their maps</div>}
          <div className="pb-map-grid">{theirs.map(card)}</div>
          {others.length > 0 && <div className="pb-map-group">Other maps</div>}
          <div className="pb-map-grid">{others.map(card)}</div>
        </div>
      )}
    </div>
  )
}
