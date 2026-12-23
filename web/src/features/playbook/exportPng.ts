// "Export PNG": one image of a board to drop in a team chat or a slide. 1500 x 1000 px:
//   left  1000 x 1000  the minimap (same tint as in the app), the data layers that are on, callouts, the drawing
//   right  500 px      title, tags, notes, checklist and the evidence (stat + sample size); the canvas grows taller
//                      when the column needs more than 1000 px
// The drawing is the editor's own SVG, rendered standalone (agent portraits inlined as data URLs so they show).

import { MAPS, mapName } from '../../lib/data'
import { layoutCallouts } from '../../lib/calloutLayout'
import { evidenceHeading } from './titles'
import { EVIDENCE_LABEL, ROUND_LABEL, SIDE_LABEL, STATUS_LABEL, type Board } from './types'

const W = 1500
const M = 1000 // map size
const PAD = 36
const C = { bg: '#121110', panel: '#1b1a18', text: '#ede8df', muted: '#b3ab9e', dim: '#9a9285', accent: '#f0b44a', warm: '#ff7d3a', border: '#302d29' }
const FONT = 'Inter, system-ui, sans-serif'
const MONO = "'JetBrains Mono', ui-monospace, monospace"

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`couldn't load ${src}`))
    img.src = src
  })
}

/** An image (minimap, agent portrait) through fetch with CORS, so the canvas stays exportable. `reload` (skip the HTTP cache) because the app's <img> tags cached it WITHOUT CORS, and that cached copy would taint it. */
async function fetchBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { mode: 'cors', cache: 'reload' })
  if (!res.ok) throw new Error(`couldn't load ${url} (HTTP ${res.status})`)
  return res.blob()
}

async function loadRemoteImage(url: string): Promise<HTMLImageElement> {
  const obj = URL.createObjectURL(await fetchBlob(url))
  try {
    return await loadImage(obj)
  } finally {
    setTimeout(() => URL.revokeObjectURL(obj), 1000)
  }
}

async function toDataUrl(url: string): Promise<string> {
  const blob = await fetchBlob(url)
  return new Promise((resolve) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.readAsDataURL(blob)
  })
}

/** The editor's drawing SVG as an image: without the selection outline / handles / unfinished shape, portraits inlined. */
async function drawingImage(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.querySelectorAll('.pb-outline, .pb-draft, .pb-handles').forEach((n) => n.remove())
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(M))
  clone.setAttribute('height', String(M))
  await Promise.all(
    [...clone.querySelectorAll('image')].map(async (im) => {
      const href = im.getAttribute('href')
      if (href && !href.startsWith('data:')) im.setAttribute('href', await toDataUrl(href).catch(() => href))
    }),
  )
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }))
  try {
    return await loadImage(url)
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

/** Word-wrap `text` into lines of at most `width` px (measureText), a word wider than a line is cut by character.
 *  More than `maxLines` lines: the last one ends in an ellipsis. `draw` false only measures. Returns the y after the last line. */
function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lh: number, maxLines = Infinity, draw = true): number {
  const fits = (t: string) => ctx.measureText(t).width <= width
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (let word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (fits(next)) {
        line = next
        continue
      }
      if (line) lines.push(line)
      while (!fits(word) && word.length > 1) {
        let n = word.length - 1
        while (n > 1 && !fits(word.slice(0, n))) n--
        lines.push(word.slice(0, n))
        word = word.slice(n)
      }
      line = word
    }
    lines.push(line)
  }
  if (lines.length > maxLines) {
    lines.length = maxLines
    let last = lines[maxLines - 1]
    while (last && !fits(`${last}…`)) last = last.slice(0, -1)
    lines[maxLines - 1] = `${last.trimEnd()}…`
  }
  for (const line of lines) {
    if (draw) ctx.fillText(line, x, y)
    y += lh
  }
  return y
}

/** Title, tags, notes, checklist, data cards and the footer in the right column. Every data card prints in full.
 *  `draw` false only measures; returns the canvas height the column needs. */
function sidePanel(ctx: CanvasRenderingContext2D, board: Board, teamName: string, H: number, draw: boolean): number {
  const x = M + PAD
  const w = W - M - PAD * 2
  const text = (t: string, tx: number, ty: number) => draw && ctx.fillText(t, tx, ty)
  if (draw) {
    ctx.fillStyle = C.panel
    ctx.fillRect(M, 0, W - M, H)
    ctx.fillStyle = C.border
    ctx.fillRect(M, 0, 1, H)
  }
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = C.accent
  ctx.font = `500 14px ${MONO}`
  let y = wrap(ctx, `RECON PLAYBOOK · VS ${teamName.toUpperCase()}`, x, 56, w, 20, 2, draw)
  ctx.fillStyle = C.text
  ctx.font = `700 34px ${FONT}`
  y = wrap(ctx, board.title, x, y + 28, w, 40, 3, draw)
  ctx.fillStyle = C.muted
  ctx.font = `500 16px ${MONO}`
  y = wrap(ctx, [mapName(board.map), SIDE_LABEL[board.side], ROUND_LABEL[board.round_type], STATUS_LABEL[board.status]].join(' · '), x, y + 6, w, 24, Infinity, draw) + 14

  const section = (label: string) => {
    ctx.fillStyle = C.dim
    ctx.font = `500 13px ${MONO}`
    text(label, x, y)
    y += 26
  }
  if (board.notes.trim()) {
    section('NOTES')
    ctx.fillStyle = '#d6cfc3'
    ctx.font = `400 18px ${FONT}`
    y = wrap(ctx, board.notes.replace(/\*\*/g, '').replace(/^- /gm, '• '), x, y, w, 26, 9, draw) + 12
  }
  if (board.checklist.length) {
    section(`CHECKLIST · ${board.checklist.filter((c) => c.done).length}/${board.checklist.length}`)
    ctx.font = `400 17px ${FONT}`
    for (const c of board.checklist.slice(0, 6)) {
      ctx.fillStyle = c.done ? C.accent : C.muted
      y = wrap(ctx, `${c.done ? '☑' : '☐'} ${c.text}`, x, y, w, 25, 2, draw)
    }
    y += 12
  }
  if (board.evidence.length) {
    section('DATA CARDS')
    for (const e of board.evidence) {
      ctx.fillStyle = C.accent
      ctx.font = `500 12px ${MONO}`
      text(EVIDENCE_LABEL[e.type].toUpperCase(), x, y)
      y += 22
      ctx.fillStyle = C.text
      ctx.font = `600 17px ${FONT}`
      y = wrap(ctx, evidenceHeading(e), x, y, w, 23, Infinity, draw)
      if (e.stat) {
        ctx.fillStyle = '#d6cfc3'
        ctx.font = `400 16px ${FONT}`
        y = wrap(ctx, e.stat, x, y, w, 22, Infinity, draw)
      }
      ctx.fillStyle = C.dim
      ctx.font = `400 14px ${FONT}`
      y = wrap(ctx, e.sample, x, y, w, 20, Infinity, draw) + 12
    }
  }
  // footer: bottom of the column, same margin left and right
  ctx.fillStyle = C.dim
  ctx.font = `400 13px ${FONT}`
  const footer = `Made with Recon · ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · data: GRID · map art: Riot Games`
  const footerH = wrap(ctx, footer, x, 0, w, 18, 2, false)
  const footerY = Math.max(H, y + 24 + footerH) - 30 - (footerH - 18)
  wrap(ctx, footer, x, footerY, w, 18, 2, draw)
  return footerY + footerH - 18 + 30
}

/** Render the board and download it as recon-playbook-<title>.png. Returns the PNG blob. */
export async function exportBoardPng(board: Board, mapEl: HTMLElement, callouts: boolean, teamName: string): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = W
  const ctx = canvas.getContext('2d')!
  // the side panel is laid out twice: measured first so the canvas can grow to fit every line, then drawn
  canvas.height = Math.max(M, Math.ceil(sidePanel(ctx, board, teamName, M, false)))
  const H = canvas.height
  ctx.fillStyle = C.bg
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#0d0c0b'
  ctx.fillRect(0, 0, M, M)

  // 1. minimap, tinted like .minimap img.base in index.css
  const ref = MAPS[board.map]
  if (ref) {
    const img = await loadRemoteImage(ref.minimap)
    ctx.save()
    ctx.globalAlpha = 0.42
    ctx.filter = 'sepia(1) hue-rotate(170deg) saturate(2.2) brightness(.8)'
    ctx.drawImage(img, 0, 0, M, M)
    ctx.restore()
  }

  // 2. data layers: the heatmap canvases already on screen, then their numbered spots
  ctx.save()
  ctx.globalAlpha = board.layer_opacity
  mapEl.querySelectorAll<HTMLCanvasElement>('.pb-layers canvas').forEach((cv) => ctx.drawImage(cv, 0, 0, M, M))
  ctx.restore()
  mapEl.querySelectorAll<HTMLElement>('.pb-layer-spot').forEach((el) => {
    const x = (parseFloat(el.style.left) / 100) * M
    const y = (parseFloat(el.style.top) / 100) * M
    ctx.fillStyle = getComputedStyle(el).backgroundColor || '#fff'
    ctx.beginPath()
    ctx.arc(x, y, 14, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = C.bg
    ctx.font = `700 15px ${MONO}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(el.textContent ?? '', x, y + 1)
  })

  // 3. callouts (same placement rules as the app)
  if (callouts && ref) {
    ctx.font = `500 15px ${MONO}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const c of layoutCallouts(ref.callouts, M, 15)) {
      ctx.lineWidth = 4
      ctx.lineJoin = 'round' // no miter spikes on A / M / V
      ctx.strokeStyle = '#000'
      ctx.strokeText(c.name.toUpperCase(), c.x * M, c.y * M)
      ctx.fillStyle = '#b3ab9e'
      ctx.fillText(c.name.toUpperCase(), c.x * M, c.y * M)
    }
  }

  // 4. the drawing
  const svg = mapEl.querySelector<SVGSVGElement>('svg.pb-svg')
  if (svg) ctx.drawImage(await drawingImage(svg), 0, 0, M, M)

  // 5. the side panel
  sidePanel(ctx, board, teamName, H, true)

  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/png'))
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `recon-playbook-${board.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board'}.png`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  return blob
}
