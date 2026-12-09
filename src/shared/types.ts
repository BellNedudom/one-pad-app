// Types and defaults shared by the main process, the preload script and the UI.

export const FONT_IDS = ['noto-sans-thai', 'sarabun', 'ibm-plex-sans-thai', 'line-seed-sans-th'] as const
export type FontId = (typeof FONT_IDS)[number]

export type ThemeMode = 'system' | 'light' | 'dark'
export type Language = 'th' | 'en'

export const FONT_SIZE_MIN = 12
export const FONT_SIZE_MAX = 32

export interface Note {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
  /** Per-note overrides. `null` means "use the app default". */
  fontFamily: FontId | null
  fontSize: number | null
  autoSave: boolean | null
}

export interface WindowState {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
}

export interface Settings {
  language: Language
  theme: ThemeMode
  fontFamily: FontId
  fontSize: number
  autoSave: boolean
  alwaysOnTop: boolean
  window?: WindowState
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'th',
  theme: 'system',
  fontFamily: 'noto-sans-thai',
  fontSize: 16,
  autoSave: true,
  alwaysOnTop: false
}

export interface AppInfo {
  platform: string
  glass: boolean
  dataDir: string
  version: string
}

export type MenuCommand = 'new' | 'save' | 'undo' | 'redo' | 'find' | 'settings'

/** The API the preload script exposes to the UI as `window.onepad`. */
export interface OnePadApi {
  platform: string
  getInfo(): Promise<AppInfo>
  listNotes(): Promise<Note[]>
  saveNote(note: Note): Promise<void>
  deleteNote(id: string): Promise<void>
  getSettings(): Promise<Settings>
  updateSettings(patch: Partial<Settings>): Promise<Settings>
  openDataFolder(): Promise<void>
  onSettingsChanged(cb: (s: Settings) => void): () => void
  onCloseRequested(cb: () => void): () => void
  onMenuCommand(cb: (cmd: MenuCommand) => void): () => void
  closeAck(): void
  closeOk(): void
}
