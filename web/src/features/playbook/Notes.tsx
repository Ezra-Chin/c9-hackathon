// Board notes as text: a tiny markdown subset (- bullets, **bold**), enough for a game plan. No HTML is ever injected.

import type { ReactNode } from 'react'

const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))

export function Notes({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let bullets: string[] = []
  const flush = () => {
    if (bullets.length) blocks.push(<ul key={`u${blocks.length}`}>{bullets.map((b, i) => <li key={i}>{bold(b)}</li>)}</ul>)
    bullets = []
  }
  for (const line of text.split('\n')) {
    const m = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (m) {
      bullets.push(m[1])
      continue
    }
    flush()
    if (line.trim()) blocks.push(<p key={`p${blocks.length}`}>{bold(line)}</p>)
  }
  flush()
  return <div className="pb-notes-view">{blocks}</div>
}
