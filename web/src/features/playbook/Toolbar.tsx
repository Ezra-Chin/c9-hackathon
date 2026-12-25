// The board editor's toolbar: the drawing tools, undo / redo / clear, callouts, shortcuts, Export PNG, and below them
// the options of the current tool (team, agent, ability or marker, colour, solid / dashed, finish).

import { AgentMenu } from './AgentMenu'
import { mapName } from '../../lib/data'
import { plural } from '../../lib/text'
import { abilityRef, kitOf } from './abilities'
import { AbilityPick, AgentPick, Swatches, TeamToggle } from './Pickers'
import { UTIL, UTIL_KINDS } from './shapes'
import { TOOLS, type Tool } from './tools'
import type { useHistory } from './history'
import type { Item, Team, UtilKind, XY } from './types'

export interface ToolbarProps {
  tool: Tool
  pickTool: (t: Tool) => void
  history: ReturnType<typeof useHistory<Item[]>>
  items: Item[]
  callouts: boolean
  setCallouts: (on: boolean) => void
  onExport: () => void
  teamName: string
  map: string
  comp: string[]
  agents: string[]
  agent: string
  setAgent: (a: string) => void
  side: Team
  setSide: (t: Team) => void
  util: UtilKind
  setUtil: (k: UtilKind) => void
  uAgent: string
  setUAgent: (a: string) => void
  ability: string
  setAbility: (id: string) => void
  colour: string
  setColour: (c: string) => void
  dashed: boolean
  setDashed: (d: boolean) => void
  draft: XY[] | null
  finishDraft: () => void
}

export function Toolbar(props: ToolbarProps) {
  const { tool, pickTool, history, items, callouts, setCallouts, onExport, teamName, map, comp, agents, agent, setAgent, side, setSide } = props
  const { util, setUtil, uAgent, setUAgent, ability, setAbility, colour, setColour, dashed, setDashed, draft, finishDraft } = props
  return (
    <div className="card pb-toolbar">
      <div className="pb-tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={tool === t.id ? 'on' : ''} onClick={() => pickTool(t.id)} title={`${t.label} (${t.key}): ${t.hint}`} aria-label={t.label}>
            <span className="pb-ico" aria-hidden>
              {t.icon}
            </span>
            <span className="pb-lbl">{t.label}</span>
          </button>
        ))}
        <span className="pb-sep" />
        <span className="pb-group">
          <button onClick={history.undo} disabled={!history.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
            ↶
          </button>
          <button onClick={history.redo} disabled={!history.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
            ↷
          </button>
          <button onClick={() => items.length && history.set(() => [])} disabled={!items.length} title="Clear the drawing (Ctrl+Z brings it back)" aria-label="Clear">
            <svg className="pb-svg-ico" viewBox="0 0 24 24" aria-hidden>
              <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5" />
            </svg>
          </button>
        </span>
        <span className="pb-sep" />
        <button className={callouts ? 'pb-toggle on' : 'pb-toggle'} aria-pressed={callouts} onClick={() => setCallouts(!callouts)} title="Callout names on the minimap" aria-label="Callouts">
          <svg className="pb-svg-ico" viewBox="0 0 24 24" aria-hidden>
            <path d="M4 5.5h16v10H13l-4 3.5v-3.5H4z" />
            <path d="M8 9.5h8M8 12.5h5" />
          </svg>
        </button>
        <span className="pb-tools-end">
          <Shortcuts />
          <button
            className="pb-export"
            onClick={onExport}
            title="Download this board as a PNG (map, layers, drawing, title and notes)"
          >
            <svg className="pb-svg-ico" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
            </svg>
            Export PNG
          </button>
        </span>
      </div>

      {/* options for the current tool */}
      <div className="pb-options">
        {tool === 'agent' && (
          <>
            <TeamToggle value={side} onChange={setSide} />
            {side === 'them' && comp.length > 0 && (
              <div className="pb-palette" title={`${teamName}'s most played comp on ${mapName(map)}`}>
                <span className="filter-label">THEIR {mapName(map).toUpperCase()} COMP</span>
                {comp.map((a) => (
                  <AgentPick key={`c-${a}`} agent={a} on={agent === a} onPick={setAgent} />
                ))}
              </div>
            )}
            <AgentMenu agents={agents} value={agent} onPick={setAgent} />
          </>
        )}
        {tool === 'utility' && (
          <>
            <TeamToggle value={side} onChange={setSide} />
            {side === 'them' && comp.length > 0 && (
              <div className="pb-palette" title={`${teamName}'s most played comp on ${mapName(map)}`}>
                <span className="filter-label">THEIR {mapName(map).toUpperCase()} COMP</span>
                {comp.map((a) => (
                  <AgentPick key={`c-${a}`} agent={a} on={uAgent === a} onPick={setUAgent} />
                ))}
              </div>
            )}
            <AgentMenu agents={agents} value={uAgent} onPick={setUAgent} generic />
            {uAgent && kitOf(uAgent).length > 0 ? (
              <AbilityPick agent={uAgent} value={abilityRef(uAgent, ability)?.id ?? kitOf(uAgent)[0].id} onPick={setAbility} />
            ) : (
              <div className="seg">
                {UTIL_KINDS.map((k) => (
                  <button key={k} className={util === k ? 'on' : ''} onClick={() => setUtil(k)}>
                    <i className="pb-swatch" style={{ background: UTIL[k].stroke }} />
                    {UTIL[k].label}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {(tool === 'arrow' || tool === 'zone') && (
          <>
            <Swatches value={colour} onChange={setColour} />
            {tool === 'arrow' && (
              <div className="seg">
                <button className={!dashed ? 'on' : ''} onClick={() => setDashed(false)}>
                  Solid (move)
                </button>
                <button className={dashed ? 'on' : ''} onClick={() => setDashed(true)}>
                  Dashed (fake / rotate)
                </button>
              </div>
            )}
            {draft && (
              <button className="mv-mini" onClick={finishDraft}>
                finish ({plural(draft.length, 'point')})
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** The keyboard shortcuts, behind a small keyboard button (hover or focus shows them). */
function Shortcuts() {
  const rows: [string, string][] = [
    ...TOOLS.map((t): [string, string] => [t.key, t.label]),
    ['Del', 'Delete the selected shape'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['Enter / double-click', 'Finish an arrow or zone'],
    ['Esc', 'Cancel / deselect'],
  ]
  return (
    <span className="pb-keys">
      <button type="button" className="pb-keys-btn" aria-label="Keyboard shortcuts">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
          <rect x="2.5" y="6" width="19" height="12" rx="2" />
          <path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6.5 14h11" />
        </svg>
      </button>
      <span className="pb-keys-pop" role="tooltip">
        {rows.map(([k, what]) => (
          <span key={k} className="pb-keys-row">
            <kbd>{k}</kbd>
            <span>{what}</span>
          </span>
        ))}
      </span>
    </span>
  )
}
