// Thai fonts bundled with the app (no internet needed).
//
// Sarabun, Noto Sans Thai and IBM Plex Sans Thai come from the @fontsource
// packages. LINE Seed Sans TH is not on npm, so its official .woff2 files
// (SIL OFL 1.1) live in src/renderer/src/assets/fonts/line-seed/.

import '@fontsource/noto-sans-thai/400.css'
import '@fontsource/noto-sans-thai/500.css'
import '@fontsource/noto-sans-thai/600.css'
import '@fontsource/noto-sans-thai/700.css'
import '@fontsource/sarabun/400.css'
import '@fontsource/sarabun/500.css'
import '@fontsource/sarabun/600.css'
import '@fontsource/sarabun/700.css'
import '@fontsource/ibm-plex-sans-thai/400.css'
import '@fontsource/ibm-plex-sans-thai/500.css'
import '@fontsource/ibm-plex-sans-thai/600.css'
import '@fontsource/ibm-plex-sans-thai/700.css'
import '../assets/fonts/line-seed/line-seed-sans-th.css'

import type { FontId } from '../../../shared/types'

export interface FontInfo {
  id: FontId
  label: string
  css: string
}

const FALLBACK = "system-ui, -apple-system, 'Segoe UI', sans-serif"

export const FONTS: FontInfo[] = [
  { id: 'noto-sans-thai', label: 'Noto Sans Thai', css: `'Noto Sans Thai', ${FALLBACK}` },
  { id: 'sarabun', label: 'Sarabun', css: `'Sarabun', ${FALLBACK}` },
  { id: 'ibm-plex-sans-thai', label: 'IBM Plex Sans Thai', css: `'IBM Plex Sans Thai', ${FALLBACK}` },
  { id: 'line-seed-sans-th', label: 'LINE Seed Sans TH', css: `'LINE Seed Sans TH', 'Noto Sans Thai', ${FALLBACK}` }
]

export const fontCss = (id: FontId): string => (FONTS.find((f) => f.id === id) ?? FONTS[0]).css
export const fontLabel = (id: FontId): string => (FONTS.find((f) => f.id === id) ?? FONTS[0]).label
