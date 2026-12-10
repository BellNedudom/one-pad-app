// Types and defaults shared by the main process, the preload script and the UI.

export const FONT_IDS = ['noto-sans-thai', 'sarabun', 'ibm-plex-sans-thai', 'line-seed-sans-th'] as const
export type FontId = (typeof FONT_IDS)[number]

export type ThemeMode = 'system' | 'light' | 'dark'
export type Language = 'th' | 'en'

export const COLOR_IDS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export type ColorId = (typeof COLOR_IDS)[number]

export const SORT_MODES = ['updated', 'created', 'az', 'za', 'manual'] as const
export type SortMode = (typeof SORT_MODES)[number]

export const VIEW_MODES = ['grid', 'list', 'compact'] as const
export type ViewMode = (typeof VIEW_MODES)[number]

/** Deleted notes stay in the trash this long. */
export const TRASH_DAYS = 30
/** How many old versions are kept for each note. */
export const MAX_VERSIONS = 20
export const MAX_TAGS = 12
export const MAX_TAG_LENGTH = 30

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
  pinned: boolean
  color: ColorId | null
  tags: string[]
  /** The folder this note is in, or null for the overview. */
  folderId: string | null
  /** When the note was moved to the trash, or null if it is not in the trash. */
  deletedAt: number | null
}

/** Everything about a note except its text. Can be changed without opening it. */
export type NoteMeta = Pick<Note, 'fontFamily' | 'fontSize' | 'autoSave' | 'pinned' | 'color' | 'tags' | 'folderId' | 'deletedAt'>

export interface Folder {
  id: string
  name: string
  createdAt: number
}

/** Folders, and the order the user dragged things into. */
export interface Library {
  folders: Folder[]
  /** Note and folder ids, first to last. Ids missing here are shown first. */
  order: string[]
}

/** An older copy of a note's text. */
export interface NoteVersion {
  id: string
  /** When this text was last edited. */
  savedAt: number
  /** When this copy was put aside. */
  keptAt: number
  title: string
  content: string
}

export interface SaveOptions {
  /** Always keep the previous text as a version, even if one was kept moments ago. */
  snapshot?: boolean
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
  sort: SortMode
  view: ViewMode
  window?: WindowState
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'th',
  theme: 'system',
  fontFamily: 'noto-sans-thai',
  fontSize: 16,
  autoSave: true,
  alwaysOnTop: false,
  sort: 'updated',
  view: 'grid'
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
  saveNote(note: Note, options?: SaveOptions): Promise<Note>
  /** Changes pin, colour, tags, font… or moves to/from the trash. Never touches the text. */
  updateMeta(id: string, patch: Partial<NoteMeta>): Promise<Note>
  /** Deletes a note and its old versions for good. */
  deleteNote(id: string): Promise<void>
  listVersions(id: string): Promise<NoteVersion[]>
  getLibrary(): Promise<Library>
  saveLibrary(library: Library): Promise<Library>
  getSettings(): Promise<Settings>
  updateSettings(patch: Partial<Settings>): Promise<Settings>
  openDataFolder(): Promise<void>
  onSettingsChanged(cb: (s: Settings) => void): () => void
  onCloseRequested(cb: () => void): () => void
  onMenuCommand(cb: (cmd: MenuCommand) => void): () => void
  closeAck(): void
  closeOk(): void
}
