import { useEffect, useState } from 'react'
import type { SaveState } from './useAutosave'

export function SaveBadge({ save, onRetry }: { save: SaveState; onRetry: () => void }) {
  // "✓ Saved" only flashes for a moment after a real save, then fades out.
  // While there are unsaved changes we keep a warning visible so the coach doesn't close the tab.
  const savedAt = save.kind === 'saved' ? save.at : null
  const [expired, setExpired] = useState<Date | null>(null) // the save whose flash has already faded
  useEffect(() => {
    if (!savedAt) return
    const t = setTimeout(() => setExpired(savedAt), 2500)
    return () => clearTimeout(t)
  }, [savedAt])
  const flash = savedAt !== null && savedAt !== expired

  if (save.kind === 'error')
    return (
      <div className="pb-save bad" title={save.message}>
        Not saved: {save.message}{' '}
        <button className="mv-mini" onClick={onRetry}>
          retry
        </button>
      </div>
    )
  if (save.kind === 'saving' || save.kind === 'pending')
    return <div className="pb-save saving">Saving…</div>
  return (
    <div className={flash ? 'pb-save saved' : 'pb-save saved hide'} aria-live="polite">
      ✓ Saved
    </div>
  )
}
