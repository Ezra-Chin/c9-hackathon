// The "Upload match" modal is opened from anywhere (sidebar, empty-database page) through this context;
// src/Root.tsx provides it and renders the modal (components/UploadMatch.tsx).

import { createContext, useContext } from 'react'

export const UploadCtx = createContext<() => void>(() => {})
export const useUpload = () => useContext(UploadCtx)
