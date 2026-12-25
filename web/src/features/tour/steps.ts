// The tour's steps, grouped into chapters. Each step can open a page (route), do something on it for the coach
// (before: click a match, open a menu, drop an agent on a board), then lights up a real element (target).
// Keep every line short and plain: what it is and why a coach cares, one or two small sentences.
// A step whose element never shows up (no data for it) is skipped. Anything a step opens, its `after` closes.

import { href, type Tab } from '../../lib/state'
import { loadStats, loadTeam } from '../../lib/data'
import { createBoard, deleteBoard, listBoards } from '../playbook/api'

export type Side = 'right' | 'bottom' | 'top' | 'left'

export interface Step {
  chapter: string
  id: string
  title: string
  text: string
  /** what to light up: a CSS selector (first match, or every match with `all`) or a function; none = centred card */
  target?: string | (() => Element[])
  all?: boolean
  /** page to open first (a hash), or null to stay put */
  route?: () => string | null | Promise<string | null>
  /** do something on the page before pointing at it (clicks, opening menus) */
  before?: () => Promise<void> | void
  /** undo what `before` opened (menus, modals) when the step is left */
  after?: () => void
  /** let the coach click inside the lit area ("try it") */
  interactive?: boolean
  /** step points into the sidebar: open it if it's collapsed */
  sidebar?: boolean
  side?: Side
}

/** What the tour made and has to clean up when it closes (the demo board). */
export interface TourCtx {
  cleanup: () => Promise<void>
}

// ------------------------------------------------------------------ small helpers for steps

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Wait (up to ms) for an element that is on screen. */
export async function waitFor(sel: string, ms = 5000): Promise<HTMLElement | null> {
  const t0 = performance.now()
  while (performance.now() - t0 < ms) {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.getBoundingClientRect().width > 0)
    if (el) return el
    await sleep(100)
  }
  return null
}

async function click(sel: string, ms?: number) {
  const el = await waitFor(sel, ms)
  el?.click()
  return el
}

/** The `.section` (or card) whose heading starts with this text, e.g. section('Every gun'). */
const section = (title: string, box = '.section') => () =>
  [...document.querySelectorAll(`main ${box}`)].filter((s) => s.querySelector('h2')?.textContent?.trim().startsWith(title)).slice(0, 1)

/** Close whatever modal is open (Add team, Upload match, + Playbook picker). */
const closeModal = () => document.querySelector<HTMLElement>('.modal-backdrop .modal-head .icon-btn')?.click()

/** Close the patch menu if it is open. */
const closePatches = () => {
  if (document.querySelector('.patch-pop')) document.querySelector<HTMLElement>('.patch-btn')?.click()
}

const DEMO_TITLE = 'Recon tour demo (safe to delete)'

// ------------------------------------------------------------------ the steps

const WELCOME = 'Welcome to Recon'

const addTeam = (chapter: string): Step => ({
  chapter,
  id: 'add-team',
  title: 'Add a team',
  text: 'Search any team in the data and add it to your list.',
  target: '.modal-backdrop .modal',
  before: () => {
    if (!document.querySelector('.modal-backdrop')) document.querySelector<HTMLElement>('[data-tour="add-team"]')?.click()
  },
  after: closeModal,
  sidebar: true,
})

const upload = (chapter: string): Step => ({
  chapter,
  id: 'upload',
  title: 'Upload match',
  text: 'Got a new GRID match file? Drop it in here and it shows up right away.',
  target: '.upload-modal',
  before: () => {
    if (!document.querySelector('.upload-modal')) document.querySelector<HTMLElement>('[data-tour="upload"]')?.click()
  },
  after: closeModal,
  sidebar: true,
})

const done = (chapter: string): Step => ({
  chapter,
  id: 'done',
  title: "You're set",
  text: 'Replay this tour any time from here.',
  target: '[data-tour="replay"]',
  sidebar: true,
  side: 'right',
})

/** Full tour on a demo team (Cloud9 if it's on the list), or a short one when the coach has no teams yet. */
export function tourSteps(team: string | null): { steps: Step[]; ctx: TourCtx } {
  if (!team)
    return {
      steps: [
        { chapter: 'Start', id: 'welcome', title: WELCOME, text: "Scout any VALORANT team from real match data. Let's get you started." },
        addTeam('Start'),
        upload('Start'),
        done('Start'),
      ],
      ctx: { cleanup: async () => {} },
    }

  const tab = (t: Tab, path: (string | number)[] = [], query = {}) => href(team, t, path, query)
  const at = (t: Tab) => () => tab(t)

  // demo data picked from this team: newest match, its most played map, a current regular
  const teamFile = loadTeam(team)
  const matchHash = async () => {
    const s = (await teamFile)?.history[0] // newest first
    return s ? tab('matches', [s.series_id, s.maps[0]?.game ?? 1]) : null
  }
  const mapId = async () => {
    const pool = (await teamFile)?.map_pool ?? []
    return pool.find((m) => m.map === 'lotus')?.map ?? pool[0]?.map ?? null
  }
  const playerHash = async () => {
    const ps = (await loadStats(team))?.players ?? []
    const p = [...ps].sort((a, b) => Number(b.current) - Number(a.current) || b.rounds - a.rounds)[0]
    return p ? tab('players', [p.id]) : null
  }

  // the demo board: made once when the Playbook chapter starts, deleted when the tour closes
  let board: Promise<string | null> | null = null
  const demoBoard = () =>
    (board ??= (async () => {
      try {
        // a board left behind by a tour that was cut short (tab closed) goes first
        for (const b of await listBoards(team)) if (b.title === DEMO_TITLE) await deleteBoard(b.id)
        return (await createBoard({ team_id: team, title: DEMO_TITLE, map: (await mapId()) ?? 'lotus' })).id
      } catch {
        return null // playbook not available: its steps get skipped
      }
    })())
  const cleanup = async () => {
    const id = board && (await board)
    board = null
    if (id) await deleteBoard(id).catch(() => {})
  }
  /** Pick a tool on the board, then an agent (and ability), then click the map at (x, y) (0..1). */
  const place = async (tool: 'Agent' | 'Utility', x: number, y: number, abilityIndex = 0, keepTool = false) => {
    const btn = (await waitFor('.pb-tools button')) && [...document.querySelectorAll<HTMLElement>('.pb-tools button')].find((b) => b.title.startsWith(tool))
    if (!btn) return
    btn.click()
    await sleep(150)
    // in Utility, "Generic" comes first in the full palette: take their comp's first agent instead
    const agent = document.querySelector<HTMLElement>('.pb-palette:not(.all) .pb-agent') ?? document.querySelector<HTMLElement>('.pb-palette .pb-agent')
    agent?.click()
    await sleep(150)
    if (tool === 'Utility') {
      const kit = [...document.querySelectorAll<HTMLElement>('.pb-abilities button')]
      kit[Math.min(abilityIndex, kit.length - 1)]?.click()
      await sleep(150)
    }
    const svg = document.querySelector<SVGSVGElement>('.pb-svg')
    if (!svg) return
    const r = svg.getBoundingClientRect()
    const at = { bubbles: true, clientX: r.left + r.width * x, clientY: r.top + r.height * y, button: 0, pointerId: 1, isPrimary: true }
    svg.dispatchEvent(new PointerEvent('pointerdown', at))
    svg.dispatchEvent(new PointerEvent('pointerup', at))
    await sleep(100)
    if (keepTool) return // leave the tool's palette open to show it
    // back to Select, so a stray click doesn't drop another one
    ;[...document.querySelectorAll<HTMLElement>('.pb-tools button')].find((b) => b.title.startsWith('Select'))?.click()
  }

  const steps: Step[] = [
    // -------- Start
    { chapter: 'Start', id: 'welcome', title: WELCOME, text: "Scout any VALORANT team from real match data. We'll click around for you, it takes a few minutes." },

    // -------- Teams
    {
      chapter: 'Teams',
      id: 'teams',
      title: 'Your teams',
      text: "Teams you're scouting live here. Click one to open its full report.",
      target: '.sidebar .nav-label, .sidebar .team-item',
      all: true,
      route: at('overview'),
      sidebar: true,
      side: 'right',
    },
    addTeam('Teams'),
    upload('Teams'),

    // -------- Overview
    {
      chapter: 'Overview',
      id: 'overview',
      title: 'The quick read',
      text: 'Record and round win rates, with the league average right next to them.',
      target: '.stats.four',
      route: at('overview'),
    },
    {
      chapter: 'Overview',
      id: 'patches',
      title: 'Patch filter',
      text: 'Only care about the latest patch? Tick it here and every tab follows.',
      target: () => [document.querySelector('.patch-picker'), document.querySelector('.patch-pop')].filter((e): e is Element => !!e),
      all: true,
      side: 'right',
      route: at('overview'),
      before: async () => {
        if (!document.querySelector('.patch-pop')) await click('.patch-btn')
        await waitFor('.patch-pop', 1500)
      },
      after: closePatches,
      interactive: true,
    },
    {
      chapter: 'Overview',
      id: 'habits',
      title: 'Top habits',
      text: 'Their strongest tendencies, each with the numbers and sample size behind it.',
      target: section('Top habits'),
      route: at('overview'),
    },

    // -------- Matches
    {
      chapter: 'Matches',
      id: 'matches',
      title: 'Match history',
      text: 'Every match they played, newest first. Let’s open the latest one.',
      target: '.match-table',
      route: at('matches'),
    },
    {
      chapter: 'Matches',
      id: 'rounds',
      title: 'Round by round',
      text: 'Each box is a round: blue won, red lost, and the tag is their buy (eco, force, full).',
      target: '.mv-rounds',
      route: at('matches'),
      before: () => void click('a.mt-row', 4000),
      interactive: true,
    },
    {
      chapter: 'Matches',
      id: 'minimap',
      title: 'Where everyone was',
      text: 'Pick a round and see positions, utility and the first kill on the map. Hit play to watch it.',
      target: '.mv-map-card',
      route: matchHash,
      before: async () => {
        const rounds = (await waitFor('.mv-rbtn')) ? document.querySelectorAll<HTMLElement>('.mv-rbtn') : []
        rounds[1]?.click() // round 2: first gun round after the pistol
      },
      interactive: true,
    },
    {
      chapter: 'Matches',
      id: 'story',
      title: 'Round story',
      text: 'The same round as a timeline: buys, utility, kills. Click a line to find it on the map.',
      target: () => [document.querySelector('.mv-story')?.closest('.card') ?? document.querySelector('.mv-story')].filter((e): e is Element => !!e),
      route: matchHash,
      side: 'left',
    },

    // -------- Maps
    {
      chapter: 'Maps',
      id: 'pool',
      title: 'Map pool',
      text: 'Win rate, sides and usual comps on every map they play.',
      target: '.pool-grid .card-link',
      route: at('maps'),
    },
    {
      chapter: 'Maps',
      id: 'first-contact',
      title: 'First contact',
      text: 'Where they take the first fight, and where they lose it. Switch attack and defense with Side above.',
      // just the two heatmaps, card to their right (over the zone list): the whole section fills the screen,
      // so the card would land on top of the maps
      target: () => [...document.querySelectorAll('main .fc-grid > .map-card')],
      all: true,
      side: 'right',
      route: async () => {
        const m = await mapId()
        return m ? tab('maps', [m]) : null
      },
    },
    {
      chapter: 'Maps',
      id: 'spike',
      title: 'Post-plant and retakes',
      text: 'How often they plant, and how their post-plants and retakes go, next to the league.',
      // the heading and its four numbers: the whole section is taller than the window
      target: () => [...document.querySelectorAll('main #spike > .section-head, main #spike > .stats')],
      all: true,
      route: async () => {
        const m = await mapId()
        return m ? tab('maps', [m]) : null
      },
    },

    // -------- Players
    {
      chapter: 'Players',
      id: 'roster',
      title: 'Roster',
      text: 'Everyone who played, with K/D, ADR and agents. Click a row for the full profile.',
      target: '.ptable-wrap',
      route: at('players'),
    },
    {
      chapter: 'Players',
      id: 'player',
      title: 'Player profile',
      text: 'One player at a glance: K/D/A, ADR, first kills and how often they hold the Op.',
      target: 'main section.stats',
      route: playerHash,
    },
    {
      chapter: 'Players',
      id: 'guns',
      title: 'Every gun',
      text: 'Every gun they used and how it went, so you know what they lean on.',
      target: section('Every gun'),
      route: playerHash,
    },
    {
      chapter: 'Players',
      id: 'by-map',
      title: 'By map',
      text: 'How this player does on each map.',
      target: section('By map'),
      route: playerHash,
    },

    // -------- Utility
    {
      chapter: 'Utility',
      id: 'util-filters',
      title: 'Utility filters',
      text: 'Pick a map, agent and ability. Side and round type (pistol, eco, full buy) narrow it down.',
      target: '.util-filters',
      route: at('utility'),
      interactive: true,
    },
    {
      chapter: 'Utility',
      id: 'util-map',
      title: 'Utility heatmap',
      text: 'Every cast on the minimap. The hot spots are their go-to setups.',
      target: '.util-body .map-card',
      route: at('utility'),
      side: 'right',
    },
    {
      chapter: 'Utility',
      id: 'util-spots',
      title: 'Top spots',
      text: 'Their favorite spots ranked, with how often they use each one.',
      target: '.util-body .spots',
      route: at('utility'),
      side: 'left',
    },

    // -------- Weapons
    {
      chapter: 'Weapons',
      id: 'guns-filter',
      title: 'Op and big guns',
      text: 'Pick the Operator, Odin, Outlaw or Marshal, then filter by player and side.',
      target: '.gun-picker, .op-filters',
      all: true,
      route: at('weapons'),
      interactive: true,
    },
    {
      chapter: 'Weapons',
      id: 'aggression',
      title: 'Timing and aggression',
      text: 'When they get Op kills and how far forward they play. Know if they peek or hold.',
      target: section('Timing and aggression'),
      route: at('weapons'),
    },

    // -------- Report
    {
      chapter: 'Report',
      id: 'report',
      title: 'Scouting report',
      text: 'The whole team on one page. Print it or save it as a PDF for your players.',
      target: '.scout-toolbar',
      route: at('scouting'),
    },

    // -------- Playbook
    {
      chapter: 'Playbook',
      id: 'pb-add',
      title: '+ Playbook',
      text: 'See something worth beating? Hit + Playbook to pin it to a board, numbers included.',
      target: '.pb-picker',
      route: at('overview'),
      before: async () => {
        if (!document.querySelector('.pb-picker')) await click('.pb-add-btn', 4000)
      },
      after: closeModal,
    },
    {
      chapter: 'Playbook',
      id: 'pb-board',
      title: 'Your boards',
      text: "Plan your counter-strats here. We made a demo board, it's gone when the tour ends.",
      target: '.pb-list',
      route: async () => {
        const id = await demoBoard()
        return id ? tab('playbook', [id]) : null
      },
      side: 'right',
    },
    {
      chapter: 'Playbook',
      id: 'pb-agent',
      title: 'Drop agents',
      text: 'Pick Agent, choose who, then click the map. Their usual comp on this map is up front.',
      target: '.pb-toolbar',
      route: async () => {
        const id = await demoBoard()
        return id ? tab('playbook', [id]) : null
      },
      before: async () => {
        if (!document.querySelector('.pb-svg [data-id]')) await place('Agent', 0.5, 0.42, 0, true)
        else [...document.querySelectorAll<HTMLElement>('.pb-tools button')].find((b) => b.title.startsWith('Agent'))?.click()
      },
    },
    {
      chapter: 'Playbook',
      id: 'pb-utility',
      title: 'Drop abilities',
      text: 'Same for utility: pick an agent and one of their abilities, then click where it goes.',
      target: () => [document.querySelector('.pb-svg')?.parentElement].filter((e): e is HTMLElement => !!e),
      route: async () => {
        const id = await demoBoard()
        return id ? tab('playbook', [id]) : null
      },
      before: async () => {
        if (document.querySelectorAll('.pb-svg [data-id]').length < 2) await place('Utility', 0.56, 0.5, 1)
        else [...document.querySelectorAll<HTMLElement>('.pb-tools button')].find((b) => b.title.startsWith('Select'))?.click()
        document.querySelector('.pb-svg')?.scrollIntoView({ block: 'center' })
      },
      side: 'left',
    },
    {
      chapter: 'Playbook',
      id: 'pb-export',
      title: 'Share it',
      text: 'Print the whole playbook or save it as a PDF. Export PNG grabs a single board.',
      target: '.pb-head-actions',
      route: async () => {
        const id = await demoBoard()
        return id ? tab('playbook', [id]) : null
      },
    },

    // -------- Finish
    {
      chapter: 'Finish',
      id: 'collapse',
      title: 'More room',
      text: 'This button shrinks the sidebar to icons.',
      target: '[data-tour="sidebar-toggle"]',
      sidebar: true,
      side: 'right',
    },
    done('Finish'),
  ]
  return { steps, ctx: { cleanup } }
}
