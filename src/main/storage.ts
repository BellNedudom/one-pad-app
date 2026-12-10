// Local storage for notes and settings.
//
// Every write is "atomic": the data goes to a temporary file first, is flushed
// to disk, and only then renamed over the real file. A crash or power cut in
// the middle of a save leaves either the old file or the new one — never a
// half-written note.

import { promises as fs, openSync, writeSync, fsyncSync, closeSync, renameSync, rmSync, mkdirSync } from 'fs'
import { join, dirname, basename } from 'path'
import { randomBytes } from 'crypto'
import {
  COLOR_IDS,
  DEFAULT_SETTINGS,
  FONT_IDS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  MAX_VERSIONS,
  SORT_MODES,
  TRASH_DAYS,
  VIEW_MODES
} from '../shared/types'
import type { FontId, Library, Note, NoteMeta, NoteVersion, SaveOptions, Settings } from '../shared/types'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** While someone keeps typing, an old version is kept at most this often. */
const VERSION_EVERY_MS = 2 * 60_000
const NOTE_ID = /^[a-zA-Z0-9-]{8,64}$/

const tmpName = (file: string) => `${file}.${randomBytes(6).toString('hex')}.tmp`

async function fsyncDir(dir: string): Promise<void> {
  if (process.platform === 'win32') return // not supported on Windows; rename is already durable enough there
  try {
    const fh = await fs.open(dir, 'r')
    await fh.sync()
    await fh.close()
  } catch {
    /* best effort */
  }
}

async function writeAtomic(file: string, data: string): Promise<void> {
  await fs.mkdir(dirname(file), { recursive: true })
  const tmp = tmpName(file)
  const fh = await fs.open(tmp, 'w')
  try {
    await fh.writeFile(data, 'utf8')
    await fh.sync()
  } finally {
    await fh.close()
  }
  // On Windows an antivirus or indexer can briefly lock the target; retry a few times.
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, file)
      break
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (attempt < 10 && RETRY_CODES.has(code)) {
        await sleep(25 * (attempt + 1))
        continue
      }
      await fs.rm(tmp, { force: true }).catch(() => {})
      throw err
    }
  }
  await fsyncDir(dirname(file))
}

/** Synchronous version, used while the app is shutting down. */
function writeAtomicSync(file: string, data: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = tmpName(file)
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

// Writes to the same file are queued so they can never overtake each other.
const queues = new Map<string, Promise<void>>()
function queuedWrite(file: string, data: string): Promise<void> {
  const prev = queues.get(file) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(() => writeAtomic(file, data))
  queues.set(file, next)
  next.finally(() => {
    if (queues.get(file) === next) queues.delete(file)
  })
  return next
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v)
const isFont = (v: unknown): v is FontId => oneOf(FONT_IDS, v)
const clampSize = (v: number) => Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(v)))

/** Trims tags, drops empty ones and duplicates. */
function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const raw of v) {
    if (typeof raw !== 'string') continue
    const tag = raw.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH)
    if (tag && !out.some((t) => t.toLowerCase() === tag.toLowerCase())) out.push(tag)
    if (out.length === MAX_TAGS) break
  }
  return out
}

function readMeta(n: Record<string, unknown>): NoteMeta {
  return {
    fontFamily: isFont(n.fontFamily) ? n.fontFamily : null,
    fontSize: typeof n.fontSize === 'number' && Number.isFinite(n.fontSize) ? clampSize(n.fontSize) : null,
    autoSave: typeof n.autoSave === 'boolean' ? n.autoSave : null,
    pinned: n.pinned === true,
    color: oneOf(COLOR_IDS, n.color) ? n.color : null,
    tags: cleanTags(n.tags),
    folderId: typeof n.folderId === 'string' && NOTE_ID.test(n.folderId) ? n.folderId : null,
    deletedAt: typeof n.deletedAt === 'number' && Number.isFinite(n.deletedAt) ? n.deletedAt : null
  }
}

/** Validates anything that claims to be a note (from disk or from the UI). */
export function sanitizeNote(raw: unknown): Note {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid note')
  const n = raw as Record<string, unknown>
  const id = str(n.id)
  if (!NOTE_ID.test(id)) throw new Error('Invalid note id')
  const now = Date.now()
  return {
    id,
    title: str(n.title).slice(0, 2000),
    content: str(n.content),
    createdAt: num(n.createdAt, now),
    updatedAt: num(n.updatedAt, now),
    ...readMeta(n)
  }
}

function sanitizeLibrary(raw: unknown): Library {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const seen = new Set<string>()
  const folders = (Array.isArray(r.folders) ? r.folders : []).flatMap((f) => {
    const id = str(f?.id)
    if (!NOTE_ID.test(id) || seen.has(id)) return []
    seen.add(id)
    return [{ id, name: str(f?.name).trim().slice(0, 60), createdAt: num(f?.createdAt, Date.now()) }]
  })
  const order = [...new Set(Array.isArray(r.order) ? r.order : [])].filter((id): id is string => typeof id === 'string' && NOTE_ID.test(id))
  return { folders, order }
}

/** Merges a partial settings update into the current settings, ignoring junk. */
export function mergeSettings(current: Settings, patch: unknown): Settings {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
  const next: Settings = { ...current }
  if (p.language === 'th' || p.language === 'en') next.language = p.language
  if (p.theme === 'system' || p.theme === 'light' || p.theme === 'dark') next.theme = p.theme
  if (isFont(p.fontFamily)) next.fontFamily = p.fontFamily
  if (typeof p.fontSize === 'number' && Number.isFinite(p.fontSize)) next.fontSize = clampSize(p.fontSize)
  if (typeof p.autoSave === 'boolean') next.autoSave = p.autoSave
  if (typeof p.alwaysOnTop === 'boolean') next.alwaysOnTop = p.alwaysOnTop
  if (oneOf(SORT_MODES, p.sort)) next.sort = p.sort
  if (oneOf(VIEW_MODES, p.view)) next.view = p.view
  if (p.window && typeof p.window === 'object') {
    const w = p.window as Record<string, unknown>
    next.window = {
      x: num(w.x, 0),
      y: num(w.y, 0),
      width: num(w.width, 1040),
      height: num(w.height, 720),
      maximized: w.maximized === true
    }
  }
  return next
}

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT'

export class Store {
  readonly root: string
  private notesDir: string
  private versionsDir: string
  private settingsFile: string
  private libraryFile: string
  private locks = new Map<string, Promise<unknown>>()

  constructor(root: string) {
    this.root = root
    this.notesDir = join(root, 'notes')
    this.versionsDir = join(root, 'versions')
    this.settingsFile = join(root, 'settings.json')
    this.libraryFile = join(root, 'library.json')
  }

  async init(): Promise<void> {
    await fs.mkdir(this.notesDir, { recursive: true })
    await fs.mkdir(this.versionsDir, { recursive: true })
    // Leftover temp files mean a save was interrupted; the real file is intact, so drop them.
    for (const dir of [this.root, this.notesDir, this.versionsDir]) {
      for (const name of await fs.readdir(dir)) {
        if (name.endsWith('.tmp')) await fs.rm(join(dir, name), { force: true }).catch(() => {})
      }
    }
  }

  private notePath(id: string): string {
    if (!NOTE_ID.test(id)) throw new Error('Invalid note id')
    return join(this.notesDir, `${id}.json`)
  }

  /** Moves an unreadable file aside instead of deleting it, so nothing is ever lost silently. */
  private async quarantine(file: string): Promise<void> {
    const dir = join(this.root, 'damaged')
    await fs.mkdir(dir, { recursive: true })
    await fs.rename(file, join(dir, `${Date.now()}-${basename(file)}`)).catch(() => {})
  }

  private versionsPath(id: string): string {
    if (!NOTE_ID.test(id)) throw new Error('Invalid note id')
    return join(this.versionsDir, `${id}.json`)
  }

  /** Runs jobs for the same note one after another, so they never mix. */
  private exclusive<T>(id: string, job: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve()
    const run = prev.catch(() => {}).then(job)
    this.locks.set(id, run)
    run
      .catch(() => {})
      .finally(() => {
        if (this.locks.get(id) === run) this.locks.delete(id)
      })
    return run
  }

  private async readNote(id: string): Promise<Note | null> {
    try {
      return sanitizeNote(JSON.parse(await fs.readFile(this.notePath(id), 'utf8')))
    } catch (err) {
      if (isMissing(err)) return null
      throw err
    }
  }

  private writeNote(note: Note): Promise<void> {
    return writeAtomic(this.notePath(note.id), JSON.stringify(note, null, 2))
  }

  /** All notes, including the ones in the trash. Notes past their 30 days are removed here. */
  async listNotes(): Promise<Note[]> {
    const names = (await fs.readdir(this.notesDir)).filter((n) => n.endsWith('.json'))
    const expired = Date.now() - TRASH_DAYS * 86_400_000
    const notes = await Promise.all(
      names.map(async (name) => {
        const file = join(this.notesDir, name)
        try {
          const note = sanitizeNote(JSON.parse(await fs.readFile(file, 'utf8')))
          if (note.deletedAt !== null && note.deletedAt < expired) {
            await this.deleteNote(note.id)
            return null
          }
          return note
        } catch (err) {
          if (isMissing(err)) return null
          console.error('Could not read note', file, err)
          await this.quarantine(file)
          return null
        }
      })
    )
    return notes.filter((n): n is Note => n !== null)
  }

  saveNote(note: Note, options: SaveOptions = {}): Promise<Note> {
    return this.exclusive(note.id, async () => {
      const old = await this.readNote(note.id)
      if (old) await this.keepVersion(old, note, options.snapshot === true)
      await this.writeNote(note)
      return note
    })
  }

  updateMeta(id: string, patch: unknown): Promise<Note> {
    return this.exclusive(id, async () => {
      const old = await this.readNote(id)
      if (!old) throw new Error('Note not found')
      const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
      const note: Note = { ...old, ...readMeta({ ...old, ...p }) }
      await this.writeNote(note)
      return note
    })
  }

  deleteNote(id: string): Promise<void> {
    return this.exclusive(id, async () => {
      await fs.rm(this.versionsPath(id), { force: true })
      await fs.rm(this.notePath(id), { force: true })
    })
  }

  // ----- version history -----

  /** Newest first. */
  async listVersions(id: string): Promise<NoteVersion[]> {
    const file = this.versionsPath(id)
    try {
      const raw: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
      if (!Array.isArray(raw)) throw new Error('Invalid version file')
      return raw.map((v) => ({
        id: str(v?.id),
        savedAt: num(v?.savedAt, 0),
        keptAt: num(v?.keptAt, 0),
        title: str(v?.title),
        content: str(v?.content)
      }))
    } catch (err) {
      if (!isMissing(err)) await this.quarantine(file)
      return []
    }
  }

  /** Keeps the text that is about to be replaced, if it is worth keeping. */
  private async keepVersion(old: Note, next: Note, force: boolean): Promise<void> {
    if (old.title === next.title && old.content === next.content) return
    if (!old.title.trim() && !old.content.trim()) return
    const versions = await this.listVersions(old.id)
    const last = versions[0]
    if (last && last.title === old.title && last.content === old.content) return
    // A big chunk of text disappearing at once is always worth a copy.
    const bigCut = old.content.length > 200 && next.content.length < old.content.length / 2
    if (!force && !bigCut && last && Date.now() - last.keptAt < VERSION_EVERY_MS) return
    const version: NoteVersion = {
      id: randomBytes(8).toString('hex'),
      savedAt: old.updatedAt,
      keptAt: Date.now(),
      title: old.title,
      content: old.content
    }
    await writeAtomic(this.versionsPath(old.id), JSON.stringify([version, ...versions].slice(0, MAX_VERSIONS)))
  }

  // ----- folders & manual order -----

  async loadLibrary(): Promise<Library> {
    try {
      return sanitizeLibrary(JSON.parse(await fs.readFile(this.libraryFile, 'utf8')))
    } catch (err) {
      if (!isMissing(err)) await this.quarantine(this.libraryFile)
      return { folders: [], order: [] }
    }
  }

  async saveLibrary(raw: unknown): Promise<Library> {
    const library = sanitizeLibrary(raw)
    await queuedWrite(this.libraryFile, JSON.stringify(library, null, 2))
    return library
  }

  async loadSettings(): Promise<Settings> {
    try {
      return mergeSettings(DEFAULT_SETTINGS, JSON.parse(await fs.readFile(this.settingsFile, 'utf8')))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') await this.quarantine(this.settingsFile)
      return { ...DEFAULT_SETTINGS }
    }
  }

  saveSettings(settings: Settings): Promise<void> {
    return queuedWrite(this.settingsFile, JSON.stringify(settings, null, 2))
  }

  saveSettingsSync(settings: Settings): void {
    writeAtomicSync(this.settingsFile, JSON.stringify(settings, null, 2))
  }
}
