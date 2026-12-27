import { createRoot } from 'react-dom/client'
import App from './App'

// The gallery restores its own position, and the browser's would land in
// whichever part of the result happens to be mounted.
window.history.scrollRestoration = 'manual'

const root = createRoot(document.getElementById('root'))
root.render(<App />)
