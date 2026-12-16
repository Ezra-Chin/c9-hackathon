// Shown instead of the app when ../public-data hasn't been built yet (fresh clone). The data is derived from the
// licensed GRID files, so it is never committed: `make data` builds it locally (see the root README).

export function NoData() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="card empty" style={{ maxWidth: 640, width: '100%' }}>
        <h3>No scouting data yet: run make data first</h3>
        <p>
          Recon's data is built on your machine from the GRID hackathon data, so it isn't in the repo. From the repo
          root, with the GRID starter repo cloned next to it as <code>../grid-data</code>:
        </p>
        <pre>make setup{'\n'}make data{'\n'}make dev</pre>
        <p>
          Then restart <code>npm run dev</code> (or rebuild). Full steps: “Quick start for judges” in the README.
        </p>
      </div>
    </main>
  )
}
