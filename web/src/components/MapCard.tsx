// Map pool card (record, map win %, attack/defense round win %, usual comps). Used by Overview and the Maps tab.

import { MAPS, mapName, pctText, type MapPoolEntry, type SideStat } from '../lib/data'
import { AgentIcon, SampleWarn } from './ui'
import { ofText, plural } from '../lib/text'

const SMALL_SAMPLE_MAPS = 3 // fewer maps than this on a map = flag it

export function MapCard({ m }: { m: MapPoolEntry }) {
  const ref = MAPS[m.map]
  const small = m.played < SMALL_SAMPLE_MAPS
  return (
    <div className="card map-pool-card">
      <div className="map-banner" style={ref ? { backgroundImage: `url(${ref.thumb})` } : undefined}>
        <span className="map-title">{mapName(m.map)}</span>
        <span className="map-record">
          {plural(m.played, 'map')} · {m.won}-{m.lost}
        </span>
      </div>
      <div className="map-body">
        <div className="win-line">
          <span className={winClass(m.win_pct)}>{pctText(m.win_pct)}</span>
          <span className="dim">map win rate</span>
          {small && <SampleWarn>{plural(m.played, 'map')}</SampleWarn>}
        </div>
        <SideBar label="ATK" s={m.attack} />
        <SideBar label="DEF" s={m.defense} />
        <div className="comps">
          <div className="filter-label">USUAL COMPS</div>
          {m.comps.map((c, i) => (
            <div key={i} className="comp-row">
              <span className="agent-row">
                {c.agents.map((a, j) => (
                  <AgentIcon key={j} agent={a} size={24} />
                ))}
              </span>
              <span className="dim small">
                {ofText(c.count, m.played)} · {c.won}W
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function SideBar({ label, s }: { label: string; s: SideStat }) {
  return (
    <div className="side-bar">
      <span className="side-label">{label}</span>
      <span className="bar">
        <span style={{ width: `${s.pct ?? 0}%` }} className={(s.pct ?? 0) >= 50 ? 'good' : 'bad'} />
        <i className="half" />
      </span>
      <span className="side-pct">{pctText(s.pct)}</span>
      <span className="dim small side-n">
        {ofText(s.won, s.played)}
      </span>
    </div>
  )
}

const winClass = (p: number | null) => (p == null ? 'win-pct' : p >= 50 ? 'win-pct good' : 'win-pct bad')
