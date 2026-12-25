// Self-contained smoke run: starts its OWN Recon (API + Vite) on a free port pair, runs `npm run check:smoke`
// against it, then stops everything it started (also on failure and Ctrl+C) and exits with the smoke check's code.
// Used by `make check` / `make smoke` / `npm run smoke`.
//
//   node scripts/smoke-run.mjs                   RECON_SMOKE_TEAMS=79 to narrow, CHROME=/path if Chrome isn't found
//
// - Never uses 8787 / 5173 (a running `make dev` keeps working next to it); the ports are asked from the OS.
// - Boards: the API gets RECON_PLAYBOOK_DB = a temporary COPY of pipeline/out/playbook.duckdb (the real one is
//   never opened). The match data (pipeline/out/recon.duckdb, or RECON_DB) is only read.
// - Skips (exit 0, one line) when there is no match database, no Chrome / Chromium or no .venv, so a fresh clone's
//   `make check` still passes. RECON_SMOKE=0 skips it on purpose.
// No dependencies beyond Node itself.

import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = join(web, '..')
const out = join(repo, 'pipeline', 'out')
const RESERVED = new Set([8787, 5173]) // `make dev`
const skip = (why) => {
  console.log(`[smoke] skipped: ${why}`)
  process.exit(0)
}

// ---------------------------------------------------------------- can it run here?
if (process.env.RECON_SMOKE === '0') skip('RECON_SMOKE=0')
const db = process.env.RECON_DB || join(out, 'recon.duckdb')
if (!existsSync(db)) skip(`no match database (${process.env.RECON_DB ? 'RECON_DB' : 'pipeline/out/recon.duckdb'}); run make db first`)
const chrome = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .filter(Boolean)
  .find((p) => (p.includes('/') ? existsSync(p) : process.env.PATH?.split(':').some((d) => existsSync(join(d, p)))))
if (!chrome) skip('no Chrome / Chromium found (set CHROME=/path/to/chrome)')
const python = [join(repo, '.venv', 'bin', 'python'), join(repo, '.venv', 'Scripts', 'python.exe')].find(existsSync)
if (!python) skip('no Python virtual environment in .venv (make setup)')

// ---------------------------------------------------------------- free ports
/** True when nothing listens on host:port (checked by binding it ourselves for a moment). */
const free = (port, host) =>
  new Promise((ok) => {
    const s = createServer()
    s.once('error', (e) => ok(e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT')) // no IPv6 at all = nothing there
    s.listen({ port, host, exclusive: true }, () => s.close(() => ok(true)))
  })
/** A port the OS hands out, free on 127.0.0.1 AND ::1 (Vite's "localhost" can be either). */
async function freePort(taken) {
  for (let i = 0; i < 50; i++) {
    const port = await new Promise((ok, bad) => {
      const s = createServer()
      s.once('error', bad)
      s.listen({ port: 0, host: '127.0.0.1' }, () => {
        const p = s.address().port
        s.close(() => ok(p))
      })
    })
    if (RESERVED.has(port) || taken.includes(port)) continue
    if ((await free(port, '127.0.0.1')) && (await free(port, '::1'))) return port
  }
  throw new Error('no free port found')
}

// ---------------------------------------------------------------- start / stop our own stack
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'recon-smoke-run-'))
const playbook = join(tmp, 'playbook.duckdb')
if (existsSync(join(out, 'playbook.duckdb'))) copyFileSync(join(out, 'playbook.duckdb'), playbook)
const log = join(tmp, 'stack.log')
const children = [] // each in its own process group, so stopping it also stops its children (uvicorn, Vite, Chrome)
let done = false

function stopAll() {
  for (const c of children) {
    if (c.exitCode !== null || c.signalCode !== null) continue
    try {
      process.kill(-c.pid, 'SIGTERM')
    } catch {
      /* already gone */
    }
  }
}
async function finish(code) {
  if (done) return
  done = true
  stopAll()
  const alive = () => children.filter((c) => c.exitCode === null && c.signalCode === null)
  for (let i = 0; i < 40 && alive().length; i++) await new Promise((r) => setTimeout(r, 100))
  for (const c of alive()) {
    try {
      process.kill(-c.pid, 'SIGKILL')
    } catch {
      /* gone */
    }
  }
  if (code !== 0 && code < 128 && existsSync(log)) { // not after Ctrl+C
    const tail = readFileSync(log, 'utf8').trim().split('\n').slice(-20).join('\n')
    if (tail) console.error(`[smoke] last lines of the test stack's log:\n${tail}`)
  }
  rmSync(tmp, { recursive: true, force: true })
  process.exit(code)
}
process.on('SIGINT', () => finish(130))
process.on('SIGTERM', () => finish(143))
process.on('SIGHUP', () => finish(129))
process.on('exit', stopAll) // last resort (an uncaught error): never leave a stack behind

const apiPort = await freePort([])
const webPort = await freePort([apiPort])
const url = `http://localhost:${webPort}`
const started = Date.now()
const logFd = openSync(log, 'a')
const stack = spawn(process.execPath, [join(web, 'scripts', 'dev.mjs'), '--port', String(webPort), '--strictPort', '--bypass-lock'], {
  cwd: web,
  detached: true,
  stdio: ['ignore', logFd, logFd],
  env: { ...process.env, RECON_API_PORT: String(apiPort), RECON_PLAYBOOK_DB: playbook },
})
children.push(stack)
console.log(`[smoke] own test stack: API 127.0.0.1:${apiPort} + website ${url} (playbook = temporary copy)`)

// wait until the website answers /api/health through its proxy (= Vite AND the API are up)
let up = false
while (!up && !done && Date.now() - started < 90_000) {
  if (stack.exitCode !== null) break
  try {
    up = (await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) })).ok
  } catch {
    /* not yet */
  }
  if (!up) await new Promise((r) => setTimeout(r, 300))
}
if (!up) {
  console.error(`[smoke] the test stack didn't come up (${stack.exitCode !== null ? `exited with ${stack.exitCode}` : 'timed out after 90 s'})`)
  await finish(1)
}
console.log(`[smoke] up after ${((Date.now() - started) / 1000).toFixed(1)} s, running npm run check:smoke`)

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const smoke = spawn(npm, ['run', '--silent', 'check:smoke'], {
  cwd: web,
  detached: true, // own group: Ctrl+C goes through finish(), which also stops its Chrome
  stdio: 'inherit',
  env: { ...process.env, RECON_URL: url },
})
children.push(smoke)
smoke.on('exit', (code, signal) => {
  console.log(`[smoke] done in ${((Date.now() - started) / 1000).toFixed(0)} s, stopping the test stack`)
  finish(code ?? (signal ? 1 : 0))
})
