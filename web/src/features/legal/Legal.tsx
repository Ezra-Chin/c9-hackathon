// Terms and Privacy (#/legal/terms, #/legal/privacy) and the footer under the sidebar. One line each.

import type { LegalDoc } from './useLegalPage'

const DOCS: Record<LegalDoc, { title: string; text: string }> = {
  terms: { title: 'Terms', text: "Fan project under Riot's Legal Jibber Jabber policy; not endorsed by Riot Games." },
  privacy: {
    title: 'Privacy',
    text: 'Recon runs on your machine and collects nothing (only the fonts load from Google Fonts; map art ships with the app).',
  },
}

export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <article className="card legal-page">
      <a className="legal-back" href="#/" onClick={(e) => (history.length > 1 ? (e.preventDefault(), history.back()) : undefined)}>
        ← Back to Recon
      </a>
      <h1>{DOCS[doc].title}</h1>
      <p>{DOCS[doc].text}</p>
    </article>
  )
}

export function LegalFooter() {
  return (
    <footer className="legal">
      © 2026 Ezra · <a href="#/legal/terms">Terms</a> · <a href="#/legal/privacy">Privacy</a>
    </footer>
  )
}
