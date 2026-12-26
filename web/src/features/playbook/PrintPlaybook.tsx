// "Export playbook": every board of this team on one printable page (#/team/{id}/playbook/print). One board per
// sheet: the map with its data layers and drawing, then the plan (notes, checklist) and the evidence with sample
// sizes. The browser's Print → "Save as PDF" makes the file to hand out; the print styles (playbook.css) hide the
// app around it and keep the dark minimap colours.

import { useEffect, useState } from 'react'
import { MAPS, mapName, shortDate, type TeamFile } from '../../lib/data'
import { CalloutLabels } from '../../components/CalloutLabels'
import { MapBase } from '../../components/ui'
import { href } from '../../lib/state'
import { DataLayer } from './DataLayers'
import { Drawing } from './Drawing'
import { Notes } from './Notes'
import { evidenceHeading } from './titles'
import { listBoardsFull } from './api'
import { EVIDENCE_LABEL, ROUND_LABEL, SIDE_LABEL, STATUS_LABEL, type Board } from './types'

export function PrintPlaybook({ team }: { team: TeamFile }) {
  const teamId = team.team.id
  const [boards, setBoards] = useState<Board[] | undefined>(undefined)
  const [error, setError] = useState('')
  const [printed] = useState(() => shortDate(new Date().toISOString()))
  useEffect(() => {
    listBoardsFull(teamId).then(setBoards, (e: Error) => {
      setError(e.message)
      setBoards([])
    })
  }, [teamId])

  const none = boards?.length === 0 && !error // nothing to print: the empty state's link is the only way on
  return (
    <div className="pb-print">
      {!none && (
        <div className="pb-print-bar card">
          <a href={href(teamId, 'playbook')}>← Back to the Playbook</a>
          {/* the print tips only matter once there is something to print */}
          {!!boards?.length && <span className="dim small">One board per page. In the print dialog pick “Save as PDF” and turn on “Background graphics”.</span>}
          <button className="primary" onClick={() => window.print()} disabled={!boards?.length}>
            Print / Save as PDF
          </button>
        </div>
      )}
      {error && <div className="upload-msg bad">{error}</div>}
      {boards === undefined && <p className="lede">Loading boards…</p>}
      {none && (
        <p className="lede">
          No boards to print yet. <a href={href(teamId, 'playbook')}>Make one in the Playbook →</a>
        </p>
      )}

      {boards && boards.length > 0 && (
        <>
          <section className="pb-sheet pb-cover">
            <div className="eyebrow">Recon Playbook</div>
            <h1>Counter-strats vs {team.team.name}</h1>
            <p className="lede">
              {boards.length} {boards.length === 1 ? 'board' : 'boards'} · {team.team.league} · printed {printed}. Ideas by
              our staff; every number is from Recon with its sample size ({team.sample.maps} maps of {team.team.name} in the data).
            </p>
            <table className="pb-toc">
              <tbody>
                {boards.map((b, i) => (
                  <tr key={b.id}>
                    <td className="mono">{String(i + 1).padStart(2, '0')}</td>
                    <td>
                      <b>{b.title}</b>
                    </td>
                    <td>{mapName(b.map)}</td>
                    <td>{SIDE_LABEL[b.side]}</td>
                    <td>{ROUND_LABEL[b.round_type]}</td>
                    <td>
                      <span className={`pb-status st-${b.status}`}>{STATUS_LABEL[b.status]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {boards.map((b, i) => (
            <Sheet key={b.id} board={b} n={i + 1} teamName={team.team.name} />
          ))}
        </>
      )}
    </div>
  )
}

function Sheet({ board: b, n, teamName }: { board: Board; n: number; teamName: string }) {
  const ref = MAPS[b.map]
  const layers = b.evidence.filter((e) => e.layer_on && e.layer && e.layer.map === b.map)
  return (
    <section className="pb-sheet">
      <div className="pb-sheet-head">
        <div>
          <div className="eyebrow">
            Board {n} · vs {teamName}
          </div>
          <h2>{b.title}</h2>
        </div>
        <div className="pb-tags">
          <span>{mapName(b.map)}</span>
          <span>{SIDE_LABEL[b.side]}</span>
          <span>{ROUND_LABEL[b.round_type]}</span>
          <span className={`pb-status st-${b.status}`}>{STATUS_LABEL[b.status]}</span>
        </div>
      </div>
      <div className="pb-sheet-body">
        <div className="minimap pb-map">
          {ref && <MapBase src={ref.minimap} name={ref.name} />}
          <div className="pb-layers" style={{ opacity: b.layer_opacity }}>
            {layers.map((e, i) => (
              <DataLayer key={e.id} layer={e.layer!} tone={i} />
            ))}
          </div>
          {ref && <CalloutLabels callouts={ref.callouts} />}
          <svg className="pb-svg" viewBox="0 0 1000 1000">
            <Drawing items={b.items} />
          </svg>
        </div>
        <div className="pb-sheet-text">
          {b.notes.trim() ? <Notes text={b.notes} /> : <p className="dim">No notes.</p>}
          {b.checklist.length > 0 && (
            <>
              <div className="filter-label">CHECKLIST</div>
              <ul className="pb-print-check">
                {b.checklist.map((c, i) => (
                  <li key={i} className={c.done ? 'done' : ''}>
                    {c.done ? '☑' : '☐'} {c.text}
                  </li>
                ))}
              </ul>
            </>
          )}
          {b.evidence.length > 0 && (
            <>
              <div className="filter-label">DATA CARDS</div>
              {b.evidence.map((e) => (
                <div key={e.id} className="pb-print-ev">
                  <span className="eyebrow">{EVIDENCE_LABEL[e.type]}</span>
                  {layers.includes(e) && <span className="pb-on-map"> · on the map</span>}
                  <div>
                    <b>{evidenceHeading(e)}</b>
                  </div>
                  {e.stat && <div>{e.stat}</div>}
                  <div className="dim small">{e.sample}</div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
