// Thai fonts bundled with the app (no internet needed).
//
// Sarabun, Noto Sans Thai and IBM Plex Sans Thai come from the @fontsource
// packages and are packed into the app at build time. LINE Seed Sans TH is not
// on npm: its .woff2 files go in src/renderer/public/fonts/line-seed/ and are
// loaded at runtime if present.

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

const LINE_SEED_FILES: [string, string][] = [
  ['LINESeedSansTH_W_Th.woff2', '100'],
  ['LINESeedSansTH_W_Rg.woff2', '400'],
  ['LINESeedSansTH_W_Bd.woff2', '700'],
  ['LINESeedSansTH_W_XBd.woff2', '800'],
  ['LINESeedSansTH_W_He.woff2', '900']
]

/** Loads LINE Seed Sans TH if its files were added. Resolves to whether it is usable. */
export async function loadLineSeed(): Promise<boolean> {
  const load = async ([file, weight]: [string, string]) => {
    const url = new URL(`fonts/line-seed/${file}`, document.baseURI).href
    const face = new FontFace('LINE Seed Sans TH', `url("${url}") format("woff2")`, { weight })
    await face.load()
    document.fonts.add(face)
  }
  // Try the regular weight first; if it is missing the font was not added, so skip the rest.
  const regular = LINE_SEED_FILES[1]
  try {
    await load(regular)
  } catch {
    return false
  }
  await Promise.allSettled(LINE_SEED_FILES.filter((f) => f !== regular).map(load))
  return true
}
