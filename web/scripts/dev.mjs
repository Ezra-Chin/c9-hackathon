// Start Recon: the local API (pipeline/api.py, Python + DuckDB) AND the website (Vite) together, in one terminal.
// Ctrl+C stops both. Used by `make dev`, `npm run dev` and PyCharm's "Web: dev" / "Recon: app" run configurations.
//
//   node scripts/dev.mjs                         API on 127.0.0.1:8787 + website on http://localhost:5173
//   node scripts/dev.mjs --port 5176             any extra arguments go to Vite
//   node scripts/dev.mjs --api-only              just the API (e.g. `make api`)
//   RECON_API_PORT=8788 node scripts/dev.mjs     another API port (Vite's /api proxy follows it)
//
// If an API is already answering on that port (e.g. started from PyCharm's "Recon: API"), it is reused.
// No dependencies beyond Node itself.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = join(web, '..')
const port = process.env.RECON_API_PORT ?? '8787'
const args = process.argv.slice(2)
const apiOnly = args.includes('--api-only')
const viteArgs = args.filter((a) => a !== '--api-only')

const python = [join(repo, '.venv', 'bin', 'python'), join(repo, '.venv', 'Scripts', 'python.exe')].find(existsSync)
const children = []
let stopping = false

function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM')
  setTimeout(() => process.exit(code), 1500).unref()
  Promise.all(children.map((c) => (c.exitCode === null ? new Promise((r) => c.on('exit', r)) : null))).then(() => process.exit(code))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

function run(name, cmd, cmdArgs, opts = {}) {
  const child = spawn(cmd, cmdArgs, { stdio: 'inherit', ...opts })
  children.push(child)
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.log(`\n[recon] ${name} stopped (${signal ?? `exit code ${code}`}), stopping the rest`)
      stop(code ?? 1)
    }
  })
  return child
}

async function apiUp() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) })
    return res.ok
  } catch {
    return false
  }
}

if (await apiUp()) {
  console.log(`[recon] an API is already running on 127.0.0.1:${port}: using it`)
  if (apiOnly) process.exit(0)
} else {
  if (!python) {
    console.error('[recon] no Python virtual environment in .venv: run `make setup` first')
    process.exit(1)
  }
  console.log(`[recon] starting the local API on http://127.0.0.1:${port} (reads pipeline/out/recon.duckdb)`)
  run('API', python, ['-m', 'uvicorn', 'api:app', '--app-dir', join(repo, 'pipeline'), '--host', '127.0.0.1', '--port', port,
    '--log-level', 'warning'], { cwd: repo, env: { ...process.env, PYTHONUNBUFFERED: '1' } })
}

if (!apiOnly) {
  run('website', process.execPath, [join(web, 'node_modules', 'vite', 'bin', 'vite.js'), ...viteArgs], {
    cwd: web,
    env: { ...process.env, RECON_API_PORT: port },
  })
}
