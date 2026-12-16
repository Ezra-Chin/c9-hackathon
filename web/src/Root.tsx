// The app + the "Upload match" modal. After an upload the data version goes up (lib/data.ts refreshData) and the
// app re-mounts with the new data: the URL keeps the page, and the modal stays open with its report.

import { useCallback, useState, useSyncExternalStore } from 'react'
import App from './App'
import { NoData } from './components/NoData'
import { UploadModal } from './components/UploadMatch'
import { TEAMS, dataVersion } from './lib/data'
import { UploadCtx } from './lib/upload'

export default function Root() {
  const version = useSyncExternalStore(dataVersion.subscribe, dataVersion.get)
  const [uploading, setUploading] = useState(false)
  const open = useCallback(() => setUploading(true), [])
  return (
    <UploadCtx.Provider value={open}>
      {TEAMS.length ? <App key={version} /> : <NoData />}
      {uploading && <UploadModal onClose={() => setUploading(false)} />}
    </UploadCtx.Provider>
  )
}
