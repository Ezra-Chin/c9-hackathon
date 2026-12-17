import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Every number comes from Recon's local API (pipeline/api.py, started together with this dev server by
// `make dev` / `npm run dev`), which works it out live from the DuckDB database on this computer. The browser
// only talks to this server; /api/... is passed on to the API on 127.0.0.1 (never to anything online).
const api = `http://127.0.0.1:${process.env.RECON_API_PORT ?? 8787}`
const proxy = { '/api': { target: api, changeOrigin: false } }

export default defineConfig({
  plugins: [react()],
  // fs.allow: the in-app Terms / Privacy pages import ../docs/legal/*.md (one copy of the text)
  server: { proxy, fs: { allow: ['..'] }, port: Number(process.env.RECON_WEB_PORT ?? 5173) },
  preview: { proxy },
})
