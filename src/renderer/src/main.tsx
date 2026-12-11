import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './lib/fonts'
import './styles.css'

// The quick note window loads only its own small part, so it opens fast.
// Loaded before rendering on purpose: React holds back content that arrives through
// <Suspense> for 300 ms, which would be added to every start.
const screen = window.location.hash === '#quick' ? import('./QuickNote') : import('./App')

void screen.then(({ default: Screen }) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Screen />
    </StrictMode>
  )
)
