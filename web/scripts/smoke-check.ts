// Web smoke test: a few pure helpers, then every main page of a running Recon rendered in headless Chrome.
// Run from web/ while Recon runs (make dev):  npm run check:smoke
// (opens RECON_URL, default http://localhost:5173; set CHROME if Chrome / Chromium isn't found on its own)
//
// Each page (a few teams × every tab, at 1280×900) must settle without:
//   - error text: "Couldn't load", "isn't running", "Something went wrong", "undefined", "NaN", "[object"
//   - horizontal overflow (page wider than the window), broken images
//   - console errors or uncaught exceptions
// Needs no packages beyond the repo's own: Chrome is driven over the DevTools protocol with Node's built-in WebSocket
// (Node 22+). Read-only: the tour is marked done, so nothing creates a board.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mainAgent, playerLabel } from '../src/lib/playerLabel'
import { handled, withoutEmpty } from '../src/features/playbook/itemEdits'
import type { UtilityItem } from '../src/features/playbook/types'

// ---------------------------------------------------------------- pure helpers
assert.equal(mainAgent([]), null)
assert.equal(mainAgent([{ agent: 'jett', maps: 2 }, { agent: 'raze', maps: 5 }, { agent: 'sova', maps: 5 }]), 'raze') // first on ties
assert.equal(playerLabel({ name: 'mitch', agents: [] }), 'mitch')
assert.match(playerLabel({ name: 'mitch', agents: [{ agent: 'breach', maps: 3 }] }), /^Breach \(mitch\)$/i)

const wall: UtilityItem = { id: 'u', kind: 'utility', x: 0.5, y: 0.5, util: 'wall', team: 'us', radius: 0.1, angle: 0 }
// size handle: grows by how much further from the centre the pointer is than where the drag started (no jump on grab)
assert.ok(Math.abs(handled(wall, 'size', [0.6, 0.5], [0.65, 0.5], false).radius - 0.15) < 1e-9)
assert.equal(handled(wall, 'size', [0.6, 0.5], [0.5, 0.5], false).radius, 0.004) // never below the minimum
// rotate handle: 5° steps, walls stay within -90..90, Shift (free) skips the snapping
assert.equal(handled(wall, 'rotate', [0.6, 0.5], [0.5, 0.6], false).angle, -90) // straight down = the same wall as -90
assert.equal(handled(wall, 'rotate', [0.6, 0.5], [0.4, 0.49], false).angle, 5)
assert.equal(handled({ ...wall, arc: 60 }, 'rotate', [0.6, 0.5], [0.4, 0.5], false).angle, 180) // cones turn all the way
assert.equal(handled(wall, 'rotate', [0.6, 0.5], [0.6, 0.51], true).angle, 5.7)
assert.deepEqual(withoutEmpty({ radius: 0.1, width: undefined }), { radius: 0.1 })
console.log('OK: player labels, board handle drags, size fields')

// ---------------------------------------------------------------- headless Chrome
const URL_ = (process.env.RECON_URL ?? 'http://localhost:5173').replace(/\/$/, '')
const WIDTH = 1280
const BAD = [/Couldn['’]t load/, /isn['’]t running/, /Something went wrong/, /\bundefined\b/, /\bNaN\b/, /\[object/]
const TABS = ['', 'matches', 'maps', 'maps/<map>', 'players', 'utility', 'weapons', 'playbook', 'scouting']
const WANT_TEAMS = (process.env.RECON_SMOKE_TEAMS ?? '79,3429,54688').split(',')

if (typeof WebSocket === 'undefined') {
  console.error('check:smoke needs Node 22+ (built-in WebSocket).')
  process.exit(1)
}

type Meta = { teams: { id: string; name: string }[] }
let meta: Meta
try {
  const res = await fetch(`${URL_}/api/meta`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  meta = (await res.json()) as Meta
} catch (e) {
  console.error(`Recon isn't answering at ${URL_} (${(e as Error).message}): start Recon first (make dev), or set RECON_URL.`)
  process.exit(1)
}
const known = new Set(meta.teams.map((t) => t.id))
const teams = WANT_TEAMS.filter((t) => known.has(t))
if (!teams.length && meta.teams.length) teams.push(meta.teams[0].id)
assert.ok(teams.length, 'no teams in the data')

const chromePath = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .filter((p): p is string => !!p)
  .find((p) => (p.includes('/') ? existsSync(p) : process.env.PATH?.split(':').some((d) => existsSync(join(d, p)))))
if (!chromePath) {
  console.error('No Chrome / Chromium found: install one or set CHROME=/path/to/chrome.')
  process.exit(1)
}

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'recon-smoke-'))
const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], {
  stdio: 'ignore',
})
/** Stop Chrome, then remove its profile folder (only once it has exited: it writes into it until then). */
const cleanup = async () => {
  const exited = chrome.exitCode !== null || chrome.signalCode !== null ? Promise.resolve() : new Promise((r) => chrome.once('exit', r))
  chrome.kill()
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
  for (let i = 0; i < 5; i++) {
    try {
      rmSync(profile, { recursive: true, force: true })
      break
    } catch {
      await new Promise((r) => setTimeout(r, 200)) // a Chrome helper may still hold a file for a moment
    }
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void cleanup().then(() => process.exit(130))) // Ctrl+C: no stray Chrome / profile

/** A minimal DevTools protocol client on one page. */
class Page {
  private id = 0
  private waiting = new Map<number, (r: { result?: unknown; error?: { message: string } }) => void>()
  events: { method: string; params: Record<string, unknown> }[] = []
  private constructor(private ws: WebSocket) {
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data))
      if (msg.id != null) this.waiting.get(msg.id)?.(msg)
      else this.events.push(msg)
    }
  }
  static async open(): Promise<Page> {
    let port = 0
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100)
      try {
        port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
      } catch {
        /* not up yet */
      }
    }
    if (!port) throw new Error('Chrome did not start')
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
    const ws = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl)
    await new Promise((ok, bad) => {
      ws.onopen = ok
      ws.onerror = bad
    })
    return new Page(ws)
  }
  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((ok, bad) =>
      this.waiting.set(id, (r) => (r.error ? bad(new Error(`${method}: ${r.error.message}`)) : ok(r.result as T))),
    )
  }
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text)
    return r.result.value
  }
  close() {
    this.ws.close()
  }
}

const fails: string[] = []
let pages = 0
try {
  const page = await Page.open()
  await page.send('Page.enable')
  await page.send('Runtime.enable')
  await page.send('Log.enable')
  await page.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 900, deviceScaleFactor: 1, mobile: false })
  await page.send('Page.navigate', { url: `${URL_}/` })
  await sleep(1500)
  await page.eval(`localStorage.setItem('recon.tourDone', '1')`)

  for (const team of teams) {
    const file = (await (await fetch(`${URL_}/api/teams/${team}`)).json()) as { map_pool: { map: string }[] }
    for (const tab of TABS) {
      const map = file.map_pool[0]?.map
      if (tab.includes('<map>') && !map) continue
      const route = `#/team/${team}${tab ? `/${tab.replace('<map>', map)}` : ''}`
      page.events = []
      // a new query string = a full page load, so every page starts fresh (hash-only changes don't remount)
      await page.send('Page.navigate', { url: `${URL_}/?smoke=${++pages}${route}` })
      // settled = the text stopped changing for 1.5 s and nothing says Loading
      let last = ''
      let stableSince = Date.now()
      const start = Date.now()
      for (;;) {
        await sleep(250)
        const text = await page.eval<string>('document.body ? document.body.innerText : ""').catch(() => '')
        if (text !== last) {
          last = text
          stableSince = Date.now()
        } else if (Date.now() - stableSince > 1500 && text && !/Loading/.test(text)) break
        if (Date.now() - start > 20000) {
          fails.push(`${route}: never settled (still loading after 20 s)`)
          break
        }
      }
      const where = `${route} @${WIDTH}`
      for (const re of BAD) {
        const m = last.match(re)
        if (m) fails.push(`${where}: shows "${last.slice(Math.max(0, m.index! - 40), m.index! + 40).replace(/\s+/g, ' ')}"`)
      }
      const layout = await page.eval<{ sw: number; iw: number; broken: string[] }>(`({
        sw: document.documentElement.scrollWidth, iw: innerWidth,
        broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('src')).map((i) => i.getAttribute('src')),
      })`)
      if (layout.sw > layout.iw) fails.push(`${where}: horizontal overflow (${layout.sw}px wide in a ${layout.iw}px window)`)
      for (const src of layout.broken) fails.push(`${where}: broken image ${src}`)
      for (const e of page.events) {
        if (e.method === 'Runtime.exceptionThrown') fails.push(`${where}: exception ${JSON.stringify((e.params.exceptionDetails as { exception?: { description?: string } }).exception?.description ?? e.params).slice(0, 200)}`)
        if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
          fails.push(`${where}: console.error ${(e.params.args as { value?: unknown; description?: string }[]).map((a) => a.value ?? a.description).join(' ').slice(0, 200)}`)
        if (e.method === 'Log.entryAdded' && (e.params.entry as { level: string }).level === 'error') {
          const entry = e.params.entry as { text: string; url?: string }
          fails.push(`${where}: ${entry.text} ${entry.url ?? ''}`.slice(0, 240))
        }
      }
    }
  }
  page.close()
} finally {
  await cleanup()
}

if (fails.length) {
  console.error(`FAIL: ${fails.length} problem(s) on ${pages} pages`)
  for (const f of fails) console.error(`  ${f}`)
  process.exit(1)
}
console.log(`OK: ${pages} pages (teams ${teams.join(', ')} × ${TABS.length} tabs) rendered at ${WIDTH}px without error text, overflow, broken images or console errors`)
