import react from '@vitejs/plugin-react'
import { existsSync, readFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// The summary JSON made by the Python pipeline lives in ../public-data (outside
// this folder). src/lib/data.ts imports it with import.meta.glob, so it gets bundled
// into the site at build time. The '@data' alias keeps those imports short and
// fs.allow lets the dev server read one folder up.
const publicData = fileURLToPath(new URL('../public-data', import.meta.url))

// Raw per-cast points (for the "dots" view) live in web/local-data/, which is
// git-ignored because they come straight from the licensed GRID data. This
// plugin serves them at /local/... in `npm run dev` ONLY, so they never end up
// in `npm run build` output. The page falls back to the heatmap without them.
const localData = fileURLToPath(new URL('./local-data', import.meta.url))
function localDataDevOnly(): Plugin {
  return {
    name: 'recon-local-data',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/local', (req, res, next) => {
        const file = normalize(join(localData, decodeURIComponent((req.url ?? '').split('?')[0])))
        if (!file.startsWith(localData) || !existsSync(file)) return next()
        res.setHeader('Content-Type', 'application/json')
        res.end(readFileSync(file))
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), localDataDevOnly()],
  resolve: { alias: { '@data': publicData } },
  server: { fs: { allow: ['..'] } },
  // Per-team JSON files are fetched on demand; never inline them into the JS bundle as data URLs.
  build: { assetsInlineLimit: (file) => (file.endsWith('.json') ? false : undefined) },
})
