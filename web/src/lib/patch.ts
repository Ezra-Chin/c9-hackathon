// Patch filter: which game patches ("12.07") the coach wants to count. Lives in the URL as
// ?patches=12.07,12.08 (left out = all patches, ?patches=none = nothing picked). Pure functions only, so the
// sum checks in scripts can import this file too.

/** null = all patches (the exact pipeline numbers); otherwise the picked patches ("?" = unknown patch). */
export type PatchSel = Set<string> | null

export interface PatchInfo {
  patch: string
  major: string
  maps: number
}

export const majorOf = (patch: string | null | undefined) => (patch && /^\d+/.test(patch) ? String(Number(patch.split('.')[0])) : '?')
export const majorLabel = (major: string) => (major === '?' ? 'Unknown' : `${major}.x`)
export const patchLabel = (patch: string | null | undefined) => (!patch || patch === '?' ? 'unknown patch' : patch)
/** Numeric sort key: 9.10 < 10.02 < 12.07. */
export const patchKey = (p: string | null | undefined) => {
  const [a, b] = (p ?? '').split('.').map(Number)
  return Number.isFinite(a) ? a * 1000 + (Number.isFinite(b) ? b : 0) : 1e9
}

/** Read ?patches= for a team. Unknown patches are dropped; picking every patch = all (null). */
export function parsePatches(raw: string | undefined, available: PatchInfo[]): PatchSel {
  if (raw === undefined || raw === '' || available.length === 0) return null
  if (raw === 'none') return new Set()
  const have = new Set(available.map((p) => p.patch))
  const picked = new Set(raw.split(',').filter((p) => have.has(p)))
  if (picked.size === 0 || picked.size === have.size) return null
  return picked
}

/** Back to the URL value ('' = all). */
export function patchesParam(sel: PatchSel, available: PatchInfo[]): string {
  if (!sel) return ''
  if (sel.size === 0) return 'none'
  if (available.every((p) => sel.has(p.patch))) return ''
  return [...sel].sort((a, b) => patchKey(a) - patchKey(b)).join(',')
}

/** Patches grouped by big patch (major version), oldest first. */
export function byMajor(available: PatchInfo[]): { major: string; patches: PatchInfo[]; maps: number }[] {
  const out = new Map<string, PatchInfo[]>()
  for (const p of [...available].sort((a, b) => patchKey(a.patch) - patchKey(b.patch))) out.set(p.major, [...(out.get(p.major) ?? []), p])
  return [...out.entries()].map(([major, patches]) => ({ major, patches, maps: patches.reduce((n, p) => n + p.maps, 0) }))
}

/** Button text: 'All patches' | '12.x' | '11.x + 12.x' | '12.07, 12.08' | '3 patches' | 'No patches'. */
export function selectionLabel(sel: PatchSel, available: PatchInfo[]): string {
  if (!sel) return 'All patches'
  if (sel.size === 0) return 'No patches'
  const groups = byMajor(available)
  const whole = groups.filter((g) => g.patches.every((p) => sel.has(p.patch)))
  const covered = whole.reduce((n, g) => n + g.patches.length, 0)
  if (whole.length && covered === sel.size) return whole.map((g) => majorLabel(g.major)).join(' + ')
  const list = [...sel].sort((a, b) => patchKey(a) - patchKey(b)).map(patchLabel)
  return list.length <= 2 ? list.join(', ') : `${list.length} patches`
}

/** Maps in the selection. */
export const selectedMaps = (sel: PatchSel, available: PatchInfo[]) =>
  available.filter((p) => !sel || sel.has(p.patch)).reduce((n, p) => n + p.maps, 0)

/** Does a game on `patch` count under the selection? */
export const inSel = (sel: PatchSel, patch: string | null | undefined) => !sel || sel.has(patch || '?')

/** Maps of a {patch: maps} count that fall in the selection (all of them with no filter). */
export const countIn = (byPatch: Record<string, number> | undefined, sel: PatchSel, fallback = 0) =>
  !byPatch ? (sel ? 0 : fallback) : Object.entries(byPatch).reduce((n, [p, k]) => n + (inSel(sel, p) ? k : 0), 0)

/** Patches of a list of maps/games, as one short label: '12.07' or '12.07 / 12.08'. */
export const patchesText = (patches: (string | null | undefined)[]) => [...new Set(patches.map((p) => p || '?'))].sort((a, b) => patchKey(a) - patchKey(b)).map(patchLabel).join(' / ')
