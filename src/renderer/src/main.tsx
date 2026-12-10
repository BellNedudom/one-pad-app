import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './lib/fonts'
import './styles.css'

// The quick note window loads only its own small part, so it opens fast.
const Screen = window.location.hash === '#quick' ? lazy(() => import('./QuickNote')) : lazy(() => import('./App'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense>
      <Screen />
    </Suspense>
  </StrictMode>
)
