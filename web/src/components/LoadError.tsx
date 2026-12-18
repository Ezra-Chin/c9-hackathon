// "Couldn't load …" + a Try again button, for any page whose data didn't arrive (usually: the local API dropped).
// lib/data.ts getJson doesn't cache failures, so retrying simply asks the API again.

export function LoadError({ title, onRetry, inline = false }: { title: string; onRetry: () => void; inline?: boolean }) {
  return (
    <div className={inline ? 'card load-error inline' : 'card load-error'} role="alert">
      <span>{title}</span>
      <button className="primary ghost" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}
