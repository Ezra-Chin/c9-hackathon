// Talking to the Playbook endpoints of the local API (/api/playbook/..., pipeline/playbook_api.py).
// Unlike the scouting data (lib/data.ts) nothing here is cached: boards change all the time.

import type { Board, BoardListItem, BoardPatch, BoardSummary, EvidenceIn } from './types'

const API = `${import.meta.env.BASE_URL}api/playbook`

/** An API answer that isn't OK. `locked` = the playbook file is held by DataGrip / PyCharm (HTTP 423). */
export class PlaybookError extends Error {
  status: number
  locked: boolean
  constructor(message: string, status: number, locked = false) {
    super(message)
    this.status = status
    this.locked = locked
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new PlaybookError("Recon's local API isn't answering. Is Recon still running (make dev)?", 0)
  }
  const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null
  if (!res.ok) {
    const detail = json?.error ?? (typeof json?.detail === 'string' ? json.detail : null) ?? `HTTP ${res.status}`
    const hint = res.status === 404 && !json ? ' (restart Recon so the API has the Playbook endpoints)' : ''
    throw new PlaybookError(`${detail}${hint}`, res.status, !!json?.locked)
  }
  return json as T
}

const enc = encodeURIComponent

export const listBoards = async (teamId: string) => (await call<{ boards: BoardListItem[] }>('GET', `/boards?team=${enc(teamId)}`)).boards
/** Every board of a team with its drawing and evidence (the printable playbook). */
export const listBoardsFull = async (teamId: string) => (await call<{ boards: Board[] }>('GET', `/boards?team=${enc(teamId)}&full=1`)).boards
export const getBoard = (id: string) => call<Board>('GET', `/boards/${enc(id)}`)
export const createBoard = (b: Pick<BoardSummary, 'team_id' | 'title' | 'map'> & Partial<Pick<BoardSummary, 'side' | 'round_type' | 'status' | 'notes'>>) =>
  call<Board>('POST', '/boards', b)
export const updateBoard = (id: string, patch: BoardPatch) => call<Board>('PUT', `/boards/${enc(id)}`, patch)
export const deleteBoard = (id: string) => call<{ deleted: boolean }>('DELETE', `/boards/${enc(id)}`)
export const duplicateBoard = (id: string) => call<Board>('POST', `/boards/${enc(id)}/duplicate`)
export const reorderBoards = async (teamId: string, ids: string[]) => (await call<{ boards: BoardListItem[] }>('POST', '/reorder', { team_id: teamId, ids })).boards
export const addEvidence = (boardId: string, ev: EvidenceIn) => call<Board>('POST', `/boards/${enc(boardId)}/evidence`, ev)
export const updateEvidence = (id: string, patch: { title?: string; layer_on?: boolean }) => call<Board>('PATCH', `/evidence/${enc(id)}`, patch)
export const deleteEvidence = (id: string) => call<Board>('DELETE', `/evidence/${enc(id)}`)
