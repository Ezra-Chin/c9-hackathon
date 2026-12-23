// Download the map art (minimap, thumbnail, splash) and agent / ability icons once from valorant-api.com into
// web/public/, so Recon runs fully local. The files are committed; run this again only after a new map or agent
// lands in pipeline/ref/ (`make assets`). Riot game assets, used under Riot's fan-content policy.
// Converts to WebP with ImageMagick (`magick`) to keep the repo small; without it the PNG / JPG is kept as is.
//
//   web/public/maps/<map>.webp          minimap (lib/data.ts mapArt())
//   web/public/maps/<map>-thumb.webp    list banner
//   web/public/maps/<map>-splash.webp   map page hero
//   web/public/agents/<agent>.webp      portrait
//   web/public/agents/<agent>-<ability id>.webp   ability icon
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = join(dirname(fileURLToPath(import.meta.url)), '..')
const ref = join(web, '..', 'pipeline', 'ref')
const force = process.argv.includes('--force')

let magick = true
try {
  execFileSync('magick', ['-version'], { stdio: 'ignore' })
} catch {
  magick = false
  console.warn('ImageMagick not found: keeping the original PNG / JPG files')
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
let total = 0

/** Fetch `url` into `<dir>/<name>.webp` (resized to at most `width` px wide), retrying twice. */
async function save(url, dir, name, width, quality = 82) {
  if (!url) return
  mkdirSync(dir, { recursive: true })
  const out = join(dir, `${name}.${magick ? 'webp' : url.split('.').pop()}`)
  if (existsSync(out) && !force) return void (total += statSync(out).size)
  let body
  for (let i = 0; i < 3 && !body; i++) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      body = Buffer.from(await res.arrayBuffer())
    } catch (e) {
      if (i === 2) throw new Error(`${url}: ${e.message}`)
    }
  }
  if (!magick) writeFileSync(out, body)
  else {
    const tmp = `${out}.src`
    writeFileSync(tmp, body)
    execFileSync('magick', [tmp, '-resize', `${width}x>`, '-quality', String(quality), '-define', 'webp:alpha-quality=90', out])
    rmSync(tmp)
  }
  total += statSync(out).size
  console.log(out.slice(web.length + 1))
}

const maps = JSON.parse(readFileSync(join(ref, 'valorant-api-maps.json'), 'utf8')).data
for (const m of maps) {
  if (!m.callouts || !m.displayIcon) continue // the same filter as pipeline/queries/teams.py refs()
  const dir = join(web, 'public', 'maps')
  const key = slug(m.displayName)
  await save(m.displayIcon, dir, key, 1024, 88)
  await save(m.listViewIcon, dir, `${key}-thumb`, 600)
  await save(m.splash, dir, `${key}-splash`, 1600, 70)
}

const agents = JSON.parse(readFileSync(join(ref, 'valorant-api-agents.json'), 'utf8')).data
for (const a of agents) {
  const dir = join(web, 'public', 'agents')
  const key = slug(a.displayName)
  await save(a.displayIcon, dir, key, 128)
  for (const x of a.abilities) if (x.displayIcon && x.slot !== 'Passive') await save(x.displayIcon, dir, `${key}-${slug(x.displayName)}`, 64)
}

console.log(`public/maps + public/agents: ${(total / 1024 / 1024).toFixed(2)} MB`)
