// Terms of Use and Privacy Policy, shown inside the app (#/legal/terms, #/legal/privacy), plus the one-line legal
// footer under the sidebar. The text lives in docs/legal/*.md (one copy, also readable on GitHub) and is rendered
// here by a tiny Markdown reader that knows only what those two files use: headings, paragraphs, lists, tables,
// **bold**, *italics*, `code` and [links](...).

import type { ReactNode } from 'react'
import terms from '../../../../docs/legal/TERMS_OF_SERVICE.md?raw'
import privacy from '../../../../docs/legal/PRIVACY_POLICY.md?raw'
import type { LegalDoc } from './useLegalPage'

const DOCS: Record<LegalDoc, string> = { terms, privacy }
// links between the two documents open the in-app page instead of the .md file
const LOCAL_LINKS: Record<string, string> = { 'TERMS_OF_SERVICE.md': '#/legal/terms', 'PRIVACY_POLICY.md': '#/legal/privacy' }

export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <article className="card legal-page">
      <a className="legal-back" href="#/" onClick={(e) => (history.length > 1 ? (e.preventDefault(), history.back()) : undefined)}>
        ← Back to Recon
      </a>
      {renderMarkdown(DOCS[doc])}
    </article>
  )
}

export function LegalFooter() {
  return (
    <footer className="legal">
      © 2026 Ezra · <a href="#/legal/terms">Terms</a> · <a href="#/legal/privacy">Privacy</a> · Recon was created under Riot Games' "Legal Jibber Jabber"
      policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.
    </footer>
  )
}

// ---------------------------------------------------------------- tiny Markdown reader

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`|\[(.+?)\]\((.+?)\)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = out.length
    if (m[1] !== undefined) out.push(<strong key={k}>{inline(m[1])}</strong>)
    else if (m[2] !== undefined) out.push(<em key={k}>{inline(m[2])}</em>)
    else if (m[3] !== undefined) out.push(<code key={k}>{m[3]}</code>)
    else {
      const url = LOCAL_LINKS[m[5]] ?? m[5]
      const external = /^https?:/.test(url)
      out.push(
        <a key={k} href={url} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
          {inline(m[4])}
        </a>,
      )
    }
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())

function renderMarkdown(md: string): ReactNode[] {
  const lines = md.split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const k = out.length
    if (!line.trim()) {
      i++
    } else if (/^#{1,4} /.test(line)) {
      const level = line.match(/^#+/)![0].length
      const text = inline(line.replace(/^#+ /, ''))
      out.push(level === 1 ? <h1 key={k}>{text}</h1> : level === 2 ? <h2 key={k}>{text}</h2> : <h3 key={k}>{text}</h3>)
      i++
    } else if (/^- /.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^- /.test(lines[i])) items.push(lines[i++].slice(2))
      out.push(
        <ul key={k}>
          {items.map((t, j) => (
            <li key={j}>{inline(t)}</li>
          ))}
        </ul>,
      )
    } else if (line.startsWith('|')) {
      const rows: string[] = []
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++])
      const [head, , ...body] = rows
      out.push(
        <div key={k} className="legal-table">
          <table className="ptable">
            <thead>
              <tr>
                {cells(head).map((c, j) => (
                  <th key={j}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, j) => (
                <tr key={j}>
                  {cells(r).map((c, n) => (
                    <td key={n}>{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
    } else {
      const para: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(#{1,4} |- |\|)/.test(lines[i])) para.push(lines[i++])
      out.push(<p key={k}>{inline(para.join(' '))}</p>)
    }
  }
  return out
}
