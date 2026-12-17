import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import './styles/insights.css'
import Root from './Root.tsx'
import { ApiDown } from './components/NoData.tsx'
import { bootstrap } from './lib/data.ts'

// Load the team list + map / agent reference from the local API first; without the API, say how to start it.
const root = createRoot(document.getElementById('root')!)
bootstrap().then((status) => root.render(<StrictMode>{status === 'down' ? <ApiDown /> : <Root />}</StrictMode>))
