// Shown instead of the app when there is nothing to show: the local API isn't running, or its database has no
// matches yet. The data is derived from the licensed GRID files, so it is never committed: `make db` loads it into
// the local DuckDB file (see the root README).

import { apiError } from '../lib/data'
import { useUpload } from '../lib/upload'

export function ApiDown() {
  if (apiError)
    return (
      <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className="card empty" style={{ maxWidth: 640, width: '100%' }}>
          <h3>Recon is running, but can't read its database</h3>
          <p>{apiError}</p>
          <button className="primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </main>
    )
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="card empty" style={{ maxWidth: 640, width: '100%' }}>
        <h3>Recon's local API isn't running</h3>
        <p>
          The website gets every number from a small program on this computer that reads the Recon database. Start Recon (the API and the website
          together) from the repo root:
        </p>
        <pre>make dev</pre>
        <p>
          Then reload this page. In PyCharm, run <b>Recon: app</b>. Started only the website (<code>vite</code>)? Start the API too with{' '}
          <code>make api</code>.
        </p>
        <button className="primary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    </main>
  )
}

export function NoData() {
  const upload = useUpload()
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="card empty" style={{ maxWidth: 640, width: '100%' }}>
        <h3>No matches in the database yet</h3>
        <p>
          Recon's data is built on your machine from the GRID hackathon data, so it isn't in the repo. Stop Recon (Ctrl+C), then from the repo root,
          with the GRID starter repo cloned next to it as <code>../grid-data</code>:
        </p>
        <pre>make db{'\n'}make dev</pre>
        <p>Or load single matches now:</p>
        <button className="primary" onClick={upload}>
          ⬆ Upload match
        </button>
      </div>
    </main>
  )
}
