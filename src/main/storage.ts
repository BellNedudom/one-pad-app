// Local storage for notes and settings.
//
// Every write is "atomic": the data goes to a temporary file first, is flushed
// to disk, and only then renamed over the real file. A crash or power cut in
// the middle of a save leaves either the old file or the new one — never a
// half-written note.

import { promises as fs, openSync, writeSync, fsyncSync, closeSync, renameSync, rmSync, mkdirSync } from 'fs'
import { join, dirname, basename } from 'path'
import { randomBytes } from 'crypto'
import { DEFAULT_SETTINGS, FONT_IDS, FONT_SIZE_MAX, FONT_SIZE_MIN } from '../shared/types'
import type { Note, Settings, FontId } from '../shared/types'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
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
const isFont = (v: unknown): v is FontId => typeof v === 'string' && (FONT_IDS as readonly string[]).includes(v)
const clampSize = (v: number) => Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(v)))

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
    fontFamily: isFont(n.fontFamily) ? n.fontFamily : null,
    fontSize: typeof n.fontSize === 'number' && Number.isFinite(n.fontSize) ? clampSize(n.fontSize) : null,
    autoSave: typeof n.autoSave === 'boolean' ? n.autoSave : null
  }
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

export class Store {
  readonly root: string
  private notesDir: string
  private settingsFile: string

  constructor(root: string) {
    this.root = root
    this.notesDir = join(root, 'notes')
    this.settingsFile = join(root, 'settings.json')
  }

  async init(): Promise<void> {
    await fs.mkdir(this.notesDir, { recursive: true })
    // Leftover temp files mean a save was interrupted; the real file is intact, so drop them.
    for (const dir of [this.root, this.notesDir]) {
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

  async listNotes(): Promise<Note[]> {
    const names = (await fs.readdir(this.notesDir)).filter((n) => n.endsWith('.json'))
    const notes = await Promise.all(
      names.map(async (name) => {
        const file = join(this.notesDir, name)
        try {
          return sanitizeNote(JSON.parse(await fs.readFile(file, 'utf8')))
        } catch (err) {
          console.error('Could not read note', file, err)
          await this.quarantine(file)
          return null
        }
      })
    )
    return notes.filter((n): n is Note => n !== null)
  }

  async saveNote(note: Note): Promise<void> {
    await queuedWrite(this.notePath(note.id), JSON.stringify(note, null, 2))
  }

  async deleteNote(id: string): Promise<void> {
    const file = this.notePath(id)
    await (queues.get(file) ?? Promise.resolve()).catch(() => {})
    await fs.rm(file, { force: true })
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
