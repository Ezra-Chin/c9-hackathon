// The board editor's drawing tools (toolbar buttons + keyboard shortcuts).

export type Tool = 'select' | 'agent' | 'utility' | 'arrow' | 'text' | 'zone' | 'eraser'
export const TOOLS: { id: Tool; label: string; icon: string; key: string; hint: string }[] = [
  { id: 'select', label: 'Select', icon: '⬚', key: 'V', hint: 'click to select, drag to move' },
  { id: 'agent', label: 'Agent', icon: '◉', key: 'A', hint: 'pick an agent below, click the map to place it' },
  { id: 'utility', label: 'Utility', icon: '◎', key: 'U', hint: 'pick an agent and one of their abilities below, click the map to place it (then back to Select to move or turn it)' },
  { id: 'arrow', label: 'Arrow', icon: '↗', key: 'R', hint: 'click points, double-click (or Enter) to finish' },
  { id: 'text', label: 'Text', icon: 'T', key: 'T', hint: 'click the map, then type' },
  { id: 'zone', label: 'Zone', icon: '⬠', key: 'Z', hint: 'click corners, double-click (or Enter) to finish' },
  { id: 'eraser', label: 'Eraser', icon: '⌫', key: 'E', hint: 'click (or drag over) shapes to delete them' },
]

export const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
