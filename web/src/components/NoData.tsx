// Shown instead of the app when there is nothing to show: the local API isn't running, or its database has no
// matches yet. The data is derived from the licensed GRID files, so it is never committed: `make db` loads it into
// the local DuckDB file (see the root README).

import { apiError } from '../lib/data'
import { useUpload } from '../lib/upload'

export function ApiDown() {
  return (
    <main className="api-down">
      <div className="card empty">
        {apiError ? (
          <>
            <h3>Recon can't read its database</h3>
            <p>{apiError}</p>
          </>
        ) : (
          <h3>
            Start Recon with <code>make dev</code>
          </h3>
        )}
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
