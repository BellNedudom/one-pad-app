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

/** Choices for the "quick note from anywhere" shortcut. '' turns it off. */
export const QUICK_SHORTCUTS = ['CommandOrControl+Shift+Space', 'CommandOrControl+Alt+N', 'Alt+Shift+N', ''] as const
export type QuickShortcut = (typeof QUICK_SHORTCUTS)[number]

export type ExportFormat = 'txt' | 'md'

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
  /** Null for a normal note. */
  lock: NoteLock | null
}

export type LockKind = 'pin' | 'password'
export const PIN_MIN = 4
export const PIN_MAX = 6
export const PASSWORD_MIN = 6
export const HINT_MAX = 40

/** A hint may remind you of the code, but must not contain it: everyone can read the hint. */
export const hintGivesAway = (hint: string, code: string): boolean => {
  const plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s/g, '')
  return plain(code).length > 0 && plain(hint).includes(plain(code))
}

/** What the UI may know about a locked note. Keys and encrypted data stay in the main process. */
export interface NoteLock {
  kind: LockKind
  /** Shown faintly in the code field, like in Telegram. Not encrypted. */
  hint: string | null
  /** "Forgot code" may use Windows Hello / Touch ID on this computer. */
  device: boolean
  /** "Forgot code" may use the recovery key. */
  recovery: boolean
  /** The title is readable on the card without unlocking. */
  showTitle: boolean
  /** The note has no code of its own: it opens together with its locked folder. */
  byFolder: boolean
  /** Unlocked right now: this copy contains the text. */
  open: boolean
}

/** What the UI may know about a locked folder. */
export interface FolderLock {
  kind: LockKind
  hint: string | null
  device: boolean
  recovery: boolean
  /** Unlocked right now: the notes in it can be read. */
  open: boolean
}

export interface LockOptions {
  kind: LockKind
  code: string
  hint: string
  device: boolean
  recovery: boolean
  showTitle: boolean
}

export type DeviceAuth = 'windows-hello' | 'touch-id'

export interface LockStatus {
  device: DeviceAuth | null
  hasRecoveryKey: boolean
}

/** The three ways into something locked. */
export type UnlockWay = { code: string } | { recovery: string } | { device: true }

export type UnlockFailure = { ok: false; reason: 'wrong' | 'cancelled' | 'unavailable' } | { ok: false; reason: 'wait'; seconds: number }
export type UnlockResult = { ok: true; note: Note } | UnlockFailure
export type FolderUnlockResult = { ok: true; notes: Note[] } | UnlockFailure

/** Everything about a note except its text. Can be changed without opening it. */
export type NoteMeta = Pick<Note, 'fontFamily' | 'fontSize' | 'autoSave' | 'pinned' | 'color' | 'tags' | 'folderId' | 'deletedAt'>

export interface Folder {
  id: string
  name: string
  createdAt: number
  /** Null for a normal folder. Decided by the main process; ignored when saving the library. */
  lock: FolderLock | null
  /** A locked folder that was deleted: it comes back when a note in it is restored from the trash. */
  removed?: boolean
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
  /** Unlocked notes stay open until OnePad is closed (0), or lock again after this many idle minutes. */
  relockAfter: number
  quickShortcut: QuickShortcut
  /** Closing the window keeps OnePad in the tray, so the quick note shortcut keeps working. Off: closing quits. */
  keepInTray: boolean
  launchAtLogin: boolean
  /** Look for a new version by itself. The only thing that uses the internet. */
  autoUpdate: boolean
  /** The "OnePad is still running" message was shown once. */
  trayNoticeShown: boolean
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
  view: 'grid',
  relockAfter: 0,
  quickShortcut: 'CommandOrControl+Shift+Space',
  keepInTray: false,
  launchAtLogin: false,
  autoUpdate: true,
  trayNoticeShown: false
}

export const RELOCK_CHOICES = [0, 1, 5, 15, 30] as const

export type UpdateStatus =
  | { state: 'unsupported' | 'idle' | 'checking' | 'none' }
  /** `manual`: OnePad cannot install it by itself here (macOS), so the download page opens instead. */
  | { state: 'available'; version: string; manual: boolean }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; during: 'check' | 'download' }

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

  lockStatus(): Promise<LockStatus>
  /** Encrypts a note. `recoveryKey` is returned only when a new one was made: show it once. */
  lockNote(id: string, options: LockOptions): Promise<{ note: Note; recoveryKey: string | null }>
  unlockNote(id: string, way: UnlockWay): Promise<UnlockResult>
  /** Forgets the key of an unlocked note. */
  relockNote(id: string): Promise<void>
  // These need the note to be unlocked at the moment.
  changeCode(id: string, kind: LockKind, code: string, hint: string): Promise<Note>
  updateLock(id: string, patch: Partial<Pick<NoteLock, 'device' | 'recovery' | 'showTitle'>>): Promise<{ note: Note; recoveryKey: string | null }>
  /** Turns it back into a normal, unencrypted note. */
  removeLock(id: string): Promise<Note>

  /** Encrypts every note in a folder, and from then on every note that is put into it. The folder is locked right away. */
  lockFolder(id: string, options: Omit<LockOptions, 'showTitle'>): Promise<{ notes: Note[]; recoveryKey: string | null }>
  unlockFolder(id: string, way: UnlockWay): Promise<FolderUnlockResult>
  relockFolder(id: string): Promise<void>
  // These need the folder to be unlocked at the moment.
  changeFolderCode(id: string, kind: LockKind, code: string, hint: string): Promise<void>
  updateFolderLock(id: string, patch: Partial<Pick<FolderLock, 'device' | 'recovery'>>): Promise<{ recoveryKey: string | null }>
  /** Turns its notes back into normal, unencrypted ones (except those with a lock of their own). */
  removeFolderLock(id: string): Promise<Note[]>

  /** Makes a new recovery key and returns it. Show it once. */
  newRecoveryKey(): Promise<string>
  copyText(text: string): Promise<void>
  /** Asks where to save, then writes a small text file. False if cancelled. */
  saveRecoveryFile(text: string): Promise<boolean>
  /** The computer was locked or is going to sleep. */
  onRelockRequested(cb: () => void): () => void

  /** Asks for a folder and writes one file per note. Locked notes must be unlocked first. Null if cancelled. */
  exportNotes(ids: string[], format: ExportFormat): Promise<{ count: number; folder: string } | null>
  /** Writes everything into one .onepad file. Null if cancelled. */
  backup(): Promise<{ count: number } | null>
  /** Adds the notes of a .onepad file. Never overwrites anything. Null if cancelled. */
  importBackup(): Promise<{ added: number; skipped: number } | null>
  /** The same for a .onepad file that was dropped on the window. */
  importBackupData(bytes: Uint8Array): Promise<{ added: number; skipped: number }>

  /** Is the global quick note shortcut working (not taken by another program)? */
  quickShortcutWorks(): Promise<boolean>
  closeQuick(): void
  /** Opens a note in the main window. */
  openInMain(id: string): void
  onQuickCloseRequested(cb: () => void): () => void
  /** The note the main window should open right after starting, if any. */
  takePendingNote(): Promise<string | null>
  onOpenNote(cb: (id: string) => void): () => void
  /** A note was saved or deleted in another OnePad window. */
  onNoteChanged(cb: (note: Note) => void): () => void
  onNoteRemoved(cb: (id: string) => void): () => void

  updateStatus(): Promise<UpdateStatus>
  onUpdateStatus(cb: (s: UpdateStatus) => void): () => void
  checkForUpdate(): Promise<void>
  downloadUpdate(): Promise<void>
  /** Restarts into the new version. Close the open note first. */
  installUpdate(): Promise<void>
  openReleases(): Promise<void>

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
  /** The user decided to stay. */
  closeCancel(): void
}
