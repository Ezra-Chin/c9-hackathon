import { MatchViewer } from './match/MatchViewer'

// On the match-viewer branch the app is just the Match Viewer.
// When merging into main: keep main's App.tsx and mount <MatchViewer /> as one more page/tab.
export default function App() {
  return <MatchViewer />
}
