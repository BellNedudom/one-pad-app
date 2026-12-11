// Local storage for notes and settings.
//
// Every write is "atomic": the data goes to a temporary file first, is flushed
// to disk, and only then renamed over the real file. A crash or power cut in
// the middle of a save leaves either the old file or the new one — never a
// half-written note.
//
// Files in the data folder:
//   notes/<id>.json       a normal note
//   notes/<id>.locked     a locked note: only dates, colour, tags etc. are readable,
//                         the title and text are encrypted (see crypto.ts)
//   versions/<id>.json    old versions (.locked when the note is locked)
//   library.json          folders and manual order
//   lock.json             public half of the recovery key, failed attempts
//   settings.json

import { promises as fs, openSync, writeSync, fsyncSync, closeSync, renameSync, rmSync, mkdirSync } from 'fs'
import { join, dirname, basename } from 'path'
import { randomBytes, randomUUID } from 'crypto'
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
import type {
  FontId,
  Library,
  LockKind,
  LockOptions,
  Note,
  NoteLock,
  NoteMeta,
  NoteVersion,
  SaveOptions,
  Settings,
  UnlockResult
} from '../shared/types'
import { HINT_MAX, hintGivesAway, PASSWORD_MIN, PIN_MAX, PIN_MIN, QUICK_SHORTCUTS, RELOCK_CHOICES } from '../shared/types'
import {
  createRecoveryKey,
  decrypt,
  encrypt,
  newCryptoId,
  newKey,
  openWithRecovery,
  sealToRecovery,
  unwrapWithCode,
  wrapWithCode,
  type CodeWrap,
  type RecoveryWrap
} from './crypto'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** While someone keeps typing, an old version is kept at most this often. */
const VERSION_EVERY_MS = 2 * 60_000
/** Old versions of one note together hold at most this many characters (the newest one always stays). */
const VERSIONS_MAX_CHARS = 10_000_000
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
  next
    .catch(() => {})
    .finally(() => {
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

/** How a locked note looks on disk. Everything here is readable by anyone, except `data`. */
interface LockedFile extends NoteMeta {
  id: string
  createdAt: number
  updatedAt: number
  lock: {
    version: 1
    /** Random id that ties all encrypted parts of this note together. */
    cid: string
    kind: LockKind
    /** Reminder shown in the code field. Readable by anyone. */
    hint: string | null
    code: CodeWrap
    recovery: RecoveryWrap | null
    device: boolean
    /** The note key protected by the operating system of this computer. */
    deviceKey: string | null
    /** Shown on the card, or null to keep the title secret. */
    title: string | null
  }
  /** Encrypted { title, content }. */
  data: string
}

/** Ways to protect a key with the operating system. Passed in, so this file needs no Electron. */
export interface DeviceKeys {
  protect(key: Buffer): string
  unprotect(blob: string): Buffer | null
  available(): Promise<boolean>
}

/** One note inside a backup file. Locked notes stay encrypted. */
export type BackupItem =
  | { type: 'plain'; note: Note; versions: NoteVersion[] }
  | { type: 'locked'; file: LockedFile; versions: string | null }

export interface BackupData {
  items: BackupItem[]
  library: Library
  recoveryPub: string | null
}

interface LockState {
  recoveryPub: string | null
  /** Public halves of recovery keys that were replaced on this computer. */
  oldRecoveryPubs: string[]
  attempts: Record<string, { count: number; until: number }>
}

const FREE_ATTEMPTS = 5
const codeIsValid = (kind: LockKind, code: string) =>
  kind === 'pin' ? new RegExp(`^\\d{${PIN_MIN},${PIN_MAX}}$`).test(code) : code.length >= PASSWORD_MIN && code.length <= 200

const cleanHint = (v: unknown): string | null => str(v).replace(/\s+/g, ' ').trim().slice(0, HINT_MAX) || null

const isCodeWrap = (v: any): v is CodeWrap =>
  !!v && [v.N, v.r, v.p].every((x) => Number.isInteger(x) && x > 0) && typeof v.salt === 'string' && typeof v.box === 'string'
const isRecoveryWrap = (v: any): v is RecoveryWrap =>
  !!v && typeof v.pub === 'string' && typeof v.eph === 'string' && typeof v.box === 'string'

/** Validates a locked note file (from disk or from a backup). */
export function sanitizeLocked(raw: unknown): LockedFile {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const lock = n.lock ?? {}
  if (!NOTE_ID.test(str(n.id))) throw new Error('Invalid note id')
  if (lock.version !== 1 || !/^[0-9a-f]{32}$/.test(str(lock.cid)) || !isCodeWrap(lock.code) || typeof n.data !== 'string') {
    throw new Error('Invalid locked note')
  }
  const now = Date.now()
  return {
    id: n.id,
    createdAt: num(n.createdAt, now),
    updatedAt: num(n.updatedAt, now),
    ...readMeta(n),
    lock: {
      version: 1,
      cid: lock.cid,
      kind: lock.kind === 'password' ? 'password' : 'pin',
      hint: cleanHint(lock.hint),
      code: lock.code,
      recovery: isRecoveryWrap(lock.recovery) ? lock.recovery : null,
      device: lock.device === true,
      deviceKey: typeof lock.deviceKey === 'string' ? lock.deviceKey : null,
      title: typeof lock.title === 'string' ? lock.title.slice(0, 2000) : null
    },
    data: n.data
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
    ...readMeta(n),
    lock: null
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
  if ((RELOCK_CHOICES as readonly unknown[]).includes(p.relockAfter)) next.relockAfter = p.relockAfter as number
  if (oneOf(QUICK_SHORTCUTS, p.quickShortcut)) next.quickShortcut = p.quickShortcut
  for (const key of ['keepInTray', 'launchAtLogin', 'autoUpdate', 'trayNoticeShown'] as const) {
    const v = p[key]
    if (typeof v === 'boolean') next[key] = v
  }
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

const errorCode = (err: unknown) => (err as NodeJS.ErrnoException)?.code
const isMissing = (err: unknown) => errorCode(err) === 'ENOENT'
/** The file system said no (EBUSY, EPERM…), as opposed to "the contents are damaged". */
const isDiskError = (err: unknown) => /^E[A-Z]+$/.test(errorCode(err) ?? '')

/** Reads JSON, waiting a moment if an antivirus has the file open. Null if there is no file. */
async function readJson(file: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'))
    } catch (err) {
      if (isMissing(err)) return null
      if (attempt < 6 && RETRY_CODES.has(errorCode(err) ?? '')) {
        await sleep(40 * (attempt + 1))
        continue
      }
      throw err
    }
  }
}

const cleanVersions = (raw: unknown): NoteVersion[] =>
  (Array.isArray(raw) ? raw : []).slice(0, MAX_VERSIONS).map((v) => ({
    id: str(v?.id),
    savedAt: num(v?.savedAt, 0),
    keptAt: num(v?.keptAt, 0),
    title: str(v?.title),
    content: str(v?.content)
  }))

type OnDisk = { kind: 'plain'; note: Note } | { kind: 'locked'; file: LockedFile }

export class Store {
  readonly root: string
  private notesDir: string
  private versionsDir: string
  private settingsFile: string
  private libraryFile: string
  private lockFile: string
  private device: DeviceKeys
  private locks = new Map<string, Promise<unknown>>()
  /** Keys of the notes that are unlocked right now. Only ever kept in memory. */
  private keys = new Map<string, Buffer>()
  /** When an old version was last kept, so most saves do not need to read the version file. */
  private versionKeptAt = new Map<string, number>()
  /** Files that exist but could not be read. They are set aside before anything is written over them. */
  private unread = new Set<string>()
  private lockState: LockState = { recoveryPub: null, oldRecoveryPubs: [], attempts: {} }

  constructor(root: string, device: DeviceKeys) {
    this.root = root
    this.device = device
    this.notesDir = join(root, 'notes')
    this.versionsDir = join(root, 'versions')
    this.settingsFile = join(root, 'settings.json')
    this.libraryFile = join(root, 'library.json')
    this.lockFile = join(root, 'lock.json')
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
    await this.finishInterruptedLocks()
    const raw = (await readJson(this.lockFile).catch(() => null)) as Partial<LockState> | null
    if (raw) {
      this.lockState = {
        recoveryPub: typeof raw.recoveryPub === 'string' ? raw.recoveryPub : null,
        oldRecoveryPubs: Array.isArray(raw.oldRecoveryPubs) ? raw.oldRecoveryPubs.filter((x) => typeof x === 'string') : [],
        attempts: raw.attempts && typeof raw.attempts === 'object' ? raw.attempts : {}
      }
    }
  }

  /**
   * Locking writes the encrypted file first and removes the readable one after. If the app
   * was killed in between, both exist: the encrypted one counts, the readable one must go.
   */
  private async finishInterruptedLocks(): Promise<void> {
    for (const name of await fs.readdir(this.notesDir)) {
      if (!name.endsWith('.locked')) continue
      const id = name.slice(0, -'.locked'.length)
      if (!NOTE_ID.test(id)) continue
      try {
        sanitizeLocked(await readJson(this.path(id, 'locked')))
      } catch {
        continue // never throw the readable copy away when the encrypted one is damaged
      }
      await fs.rm(this.path(id, 'json'), { force: true }).catch(() => {})
      await fs.rm(this.versionsPath(id, 'json'), { force: true }).catch(() => {})
    }
  }

  private path(id: string, ext: 'json' | 'locked'): string {
    if (!NOTE_ID.test(id)) throw new Error('Invalid note id')
    return join(this.notesDir, `${id}.${ext}`)
  }

  private versionsPath(id: string, ext: 'json' | 'locked'): string {
    if (!NOTE_ID.test(id)) throw new Error('Invalid note id')
    return join(this.versionsDir, `${id}.${ext}`)
  }

  /** Moves an unreadable file aside instead of deleting it, so nothing is ever lost silently. */
  private async quarantine(file: string): Promise<void> {
    const dir = join(this.root, 'damaged')
    await fs.mkdir(dir, { recursive: true })
    await fs.rename(file, join(dir, `${Date.now()}-${basename(file)}`)).catch(() => {})
  }

  private setAsideIfUnread(file: string): void {
    if (!this.unread.delete(file)) return
    try {
      mkdirSync(join(this.root, 'damaged'), { recursive: true })
      renameSync(file, join(this.root, 'damaged', `${Date.now()}-${basename(file)}`))
    } catch (err) {
      if (!isMissing(err)) console.error('Could not set aside', file, err)
    }
  }

  /** Resolves when everything that was asked to be written is on disk. */
  async idle(): Promise<void> {
    while (this.busy) await Promise.allSettled([...this.locks.values(), ...queues.values()])
  }
  get busy(): boolean {
    return this.locks.size + queues.size > 0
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

  private async read(id: string, mayBeLocked = true): Promise<OnDisk | null> {
    const locked = mayBeLocked ? await readJson(this.path(id, 'locked')) : null
    if (locked !== null) return { kind: 'locked', file: sanitizeLocked(locked) }
    const plain = await readJson(this.path(id, 'json'))
    return plain === null ? null : { kind: 'plain', note: sanitizeNote(plain) }
  }

  private writePlain(note: Note): Promise<void> {
    const { lock: _none, ...data } = note
    return writeAtomic(this.path(note.id, 'json'), JSON.stringify(data, null, 2))
  }

  private writeLocked(file: LockedFile): Promise<void> {
    return writeAtomic(this.path(file.id, 'locked'), JSON.stringify(file, null, 2))
  }

  /** The note as the overview may see it: without its text, and without a secret title. */
  private redacted(file: LockedFile): Note {
    return { ...this.describe(file), title: file.lock.title ?? '', content: '' }
  }

  /** What the overview gets: readable while the note is unlocked, without its text otherwise. */
  private present(file: LockedFile): Note {
    const key = this.keys.get(file.id)
    return key ? this.decryptNote(file, key) : this.redacted(file)
  }

  private describe(file: LockedFile): Note {
    const { lock, data: _data, ...rest } = file
    const info: NoteLock = {
      kind: lock.kind,
      hint: lock.hint,
      device: lock.device,
      recovery: lock.recovery !== null,
      showTitle: lock.title !== null,
      open: false
    }
    return { ...rest, title: '', content: '', lock: info }
  }

  private decryptNote(file: LockedFile, key: Buffer): Note {
    const text = JSON.parse(decrypt(key, file.data, `${file.lock.cid}:note`).toString('utf8'))
    const note = this.describe(file)
    return { ...note, title: str(text.title), content: str(text.content), lock: { ...note.lock!, open: true } }
  }

  private encryptText = (cid: string, key: Buffer, title: string, content: string) =>
    encrypt(key, JSON.stringify({ title, content }), `${cid}:note`)

  // ----- notes -----

  /**
   * All notes, including the ones in the trash. Notes past their 30 days are removed here.
   * Locked notes come without their text, unless they are unlocked at the moment.
   */
  async listNotes(): Promise<Note[]> {
    const ids = new Set<string>()
    const lockedIds = new Set<string>()
    for (const name of await fs.readdir(this.notesDir)) {
      const m = /^(.+)\.(json|locked)$/.exec(name)
      if (!m || !NOTE_ID.test(m[1])) continue
      ids.add(m[1])
      if (m[2] === 'locked') lockedIds.add(m[1])
    }
    const expired = Date.now() - TRASH_DAYS * 86_400_000
    const notes = await Promise.all(
      [...ids].map(async (id) => {
        try {
          // Looking for an encrypted file only where there is one halves the work. (If the note got
          // locked this very moment, its readable file is gone and the full lookup finds it.)
          const found = (await this.read(id, lockedIds.has(id))) ?? (await this.read(id))
          if (!found) return null
          const note = found.kind === 'plain' ? found.note : this.present(found.file)
          if (note.deletedAt !== null && note.deletedAt < expired) {
            await this.deleteNote(id)
            return null
          }
          return note
        } catch (err) {
          console.error('Could not read note', id, err)
          // Only set aside files that are really damaged, not ones another program is holding.
          if (!isDiskError(err)) {
            const locked = await fs.stat(this.path(id, 'locked')).then(() => true, () => false)
            await this.quarantine(this.path(id, locked ? 'locked' : 'json'))
          }
          return null
        }
      })
    )
    return notes.filter((n): n is Note => n !== null)
  }

  /** Saves the text. For a locked note this only works while it is unlocked. */
  saveNote(note: Note, options: SaveOptions = {}): Promise<Note> {
    return this.exclusive(note.id, async () => {
      const old = await this.read(note.id)
      if (old?.kind === 'locked') {
        const key = this.keys.get(note.id)
        if (!key) throw new Error('Note is locked')
        const { file } = old
        await this.keepVersion(this.decryptNote(file, key), note, options.snapshot === true, { cid: file.lock.cid, key })
        const next: LockedFile = {
          ...file,
          ...readMeta({ ...note }),
          updatedAt: note.updatedAt,
          lock: { ...file.lock, title: file.lock.title === null ? null : note.title },
          data: this.encryptText(file.lock.cid, key, note.title, note.content)
        }
        await this.writeLocked(next)
        return this.present(next)
      }
      if (old) await this.keepVersion(old.note, note, options.snapshot === true)
      await this.writePlain(note)
      return note
    })
  }

  updateMeta(id: string, patch: unknown): Promise<Note> {
    return this.exclusive(id, async () => {
      const old = await this.read(id)
      if (!old) throw new Error('Note not found')
      const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
      if (old.kind === 'locked') {
        const file: LockedFile = { ...old.file, ...readMeta({ ...old.file, ...p }) }
        await this.writeLocked(file)
        return this.present(file)
      }
      const note: Note = { ...old.note, ...readMeta({ ...old.note, ...p }) }
      await this.writePlain(note)
      return note
    })
  }

  deleteNote(id: string): Promise<void> {
    return this.exclusive(id, async () => {
      for (const ext of ['json', 'locked'] as const) {
        await fs.rm(this.versionsPath(id, ext), { force: true })
        await fs.rm(this.path(id, ext), { force: true })
      }
      this.forgetKey(id)
      this.versionKeptAt.delete(id)
    })
  }

  // ----- version history -----

  /** Newest first. For a locked note this only works while it is unlocked. */
  async listVersions(id: string): Promise<NoteVersion[]> {
    const found = await this.read(id)
    if (found?.kind !== 'locked') return this.readVersions(id)
    const key = this.keys.get(id)
    if (!key) throw new Error('Note is locked')
    return this.readVersions(id, { cid: found.file.lock.cid, key })
  }

  private async readVersions(id: string, secret?: { cid: string; key: Buffer }): Promise<NoteVersion[]> {
    const file = this.versionsPath(id, secret ? 'locked' : 'json')
    try {
      let raw = await readJson(file)
      if (raw === null) return []
      if (secret) raw = JSON.parse(decrypt(secret.key, str((raw as any).data), `${secret.cid}:versions`).toString('utf8'))
      if (!Array.isArray(raw)) throw new Error('Invalid version file')
      return cleanVersions(raw)
    } catch (err) {
      if (isDiskError(err)) throw err // the file is fine, it just cannot be read right now
      await this.quarantine(file)
      return []
    }
  }

  private writeVersions(id: string, versions: NoteVersion[], secret?: { cid: string; key: Buffer }): Promise<void> {
    const json = JSON.stringify(versions)
    return secret
      ? writeAtomic(this.versionsPath(id, 'locked'), JSON.stringify({ data: encrypt(secret.key, json, `${secret.cid}:versions`) }))
      : writeAtomic(this.versionsPath(id, 'json'), json)
  }

  /** Keeps the text that is about to be replaced, if it is worth keeping. */
  private async keepVersion(old: Note, next: Note, force: boolean, secret?: { cid: string; key: Buffer }): Promise<void> {
    if (old.title === next.title && old.content === next.content) return
    if (!old.title.trim() && !old.content.trim()) return
    // A big chunk of text disappearing at once is always worth a copy.
    const bigCut = old.content.length > 200 && next.content.length < old.content.length / 2
    const recent = (at: number) => !force && !bigCut && Date.now() - at < VERSION_EVERY_MS
    if (recent(this.versionKeptAt.get(old.id) ?? 0)) return
    const versions = await this.readVersions(old.id, secret)
    const last = versions[0]
    if (last && last.title === old.title && last.content === old.content) return
    if (last && recent(last.keptAt)) {
      this.versionKeptAt.set(old.id, last.keptAt)
      return
    }
    const version: NoteVersion = {
      id: randomBytes(8).toString('hex'),
      savedAt: old.updatedAt,
      keptAt: Date.now(),
      title: old.title,
      content: old.content
    }
    let chars = 0
    const kept = [version, ...versions].slice(0, MAX_VERSIONS).filter((v, i) => (chars += v.title.length + v.content.length) <= VERSIONS_MAX_CHARS || i === 0)
    await this.writeVersions(old.id, kept, secret)
    this.versionKeptAt.set(old.id, version.keptAt)
  }

  // ----- locking -----

  get hasRecoveryKey(): boolean {
    return this.lockState.recoveryPub !== null
  }

  private saveLockState = () => queuedWrite(this.lockFile, JSON.stringify(this.lockState, null, 2))

  private rememberKey(id: string, key: Buffer): void {
    if (this.keys.get(id) !== key) this.forgetKey(id)
    this.keys.set(id, key)
  }

  private forgetKey(id: string): void {
    this.keys.get(id)?.fill(0)
    this.keys.delete(id)
  }

  /** Locks a note again: forgets its key, after any save that is still running. */
  relock(id: string): Promise<void> {
    return this.exclusive(id, async () => this.forgetKey(id))
  }

  async relockAll(): Promise<void> {
    await Promise.all([...this.keys.keys()].map((id) => this.relock(id)))
  }

  /** Makes a new recovery key. Notes that are locked already switch to it when next unlocked. */
  async newRecoveryKey(): Promise<string> {
    const { text, pub } = createRecoveryKey()
    if (this.lockState.recoveryPub) this.lockState.oldRecoveryPubs.push(this.lockState.recoveryPub)
    this.lockState.recoveryPub = pub
    await this.saveLockState()
    return text
  }

  lockNote(id: string, options: LockOptions): Promise<{ note: Note; recoveryKey: string | null }> {
    return this.exclusive(id, async () => {
      const found = await this.read(id)
      if (found?.kind !== 'plain') throw new Error('Nothing to lock')
      if (!codeIsValid(options.kind, options.code) || hintGivesAway(options.hint, options.code)) throw new Error('Invalid code')
      const { note } = found
      const recoveryKey = options.recovery && !this.hasRecoveryKey ? await this.newRecoveryKey() : null

      const key = newKey()
      const cid = newCryptoId()
      const device = options.device && (await this.device.available())
      const file: LockedFile = {
        id,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        ...readMeta({ ...note }),
        lock: {
          version: 1,
          cid,
          kind: options.kind,
          hint: cleanHint(options.hint),
          code: await wrapWithCode(key, options.code, cid),
          recovery: options.recovery ? sealToRecovery(key, this.lockState.recoveryPub!, cid) : null,
          device,
          deviceKey: device ? this.device.protect(key) : null,
          title: options.showTitle ? note.title : null
        },
        data: this.encryptText(cid, key, note.title, note.content)
      }
      // Encrypted files first, and proven readable, before the readable ones are removed.
      const versions = await this.readVersions(id)
      if (versions.length) await this.writeVersions(id, versions, { cid, key })
      await this.writeLocked(file)
      const check = this.decryptNote(sanitizeLocked(await readJson(this.path(id, 'locked'))), key)
      if (check.title !== note.title || check.content !== note.content) throw new Error('Encryption check failed')
      await fs.rm(this.path(id, 'json'), { force: true })
      await fs.rm(this.versionsPath(id, 'json'), { force: true })
      this.rememberKey(id, key)
      return { note: check, recoveryKey }
    })
  }

  private async lockedFile(id: string): Promise<LockedFile> {
    const found = await this.read(id)
    if (found?.kind !== 'locked') throw new Error('Note is not locked')
    return found.file
  }

  /** After getting in, by whichever way: bring the other ways in up to date. */
  private async finishUnlock(file: LockedFile, key: Buffer): Promise<UnlockResult> {
    const note = this.decryptNote(file, key)
    this.rememberKey(file.id, key)
    if (this.lockState.attempts[file.id]) {
      delete this.lockState.attempts[file.id]
      await this.saveLockState()
    }
    const { lock } = file
    const next = { ...lock }
    // A note that came from another computer (backup) gets this computer's protection now.
    if (lock.device && (!lock.deviceKey || !this.device.unprotect(lock.deviceKey)) && (await this.device.available())) {
      next.deviceKey = this.device.protect(key)
    }
    const { recoveryPub, oldRecoveryPubs } = this.lockState
    if (lock.recovery && recoveryPub && oldRecoveryPubs.includes(lock.recovery.pub)) next.recovery = sealToRecovery(key, recoveryPub, lock.cid)
    if (next.deviceKey !== lock.deviceKey || next.recovery !== lock.recovery) await this.writeLocked({ ...file, lock: next })
    return { ok: true, note }
  }

  unlockWithCode(id: string, code: string): Promise<UnlockResult> {
    return this.exclusive(id, async () => {
      const file = await this.lockedFile(id)
      const tries = this.lockState.attempts[id] ?? { count: 0, until: 0 }
      const wait = Math.ceil((tries.until - Date.now()) / 1000)
      if (wait > 0) return { ok: false, reason: 'wait', seconds: Math.min(wait, 900) }
      const key = await unwrapWithCode(file.lock.code, code, file.lock.cid)
      if (key) return this.finishUnlock(file, key)
      // After 5 wrong codes: wait 30 s, then 1 min, 2 min… up to 15 minutes.
      const count = tries.count + 1
      const seconds = count < FREE_ATTEMPTS ? 0 : Math.min(900, 30 * 2 ** (count - FREE_ATTEMPTS))
      this.lockState.attempts[id] = { count, until: seconds ? Date.now() + seconds * 1000 : 0 }
      await this.saveLockState()
      return seconds ? { ok: false, reason: 'wait', seconds } : { ok: false, reason: 'wrong' }
    })
  }

  /** The caller must have checked the user with the operating system first. */
  unlockWithDeviceKey(id: string): Promise<UnlockResult> {
    return this.exclusive(id, async () => {
      const file = await this.lockedFile(id)
      const key = file.lock.device && file.lock.deviceKey ? this.device.unprotect(file.lock.deviceKey) : null
      if (!key) return { ok: false, reason: 'unavailable' }
      try {
        return await this.finishUnlock(file, key)
      } catch {
        return { ok: false, reason: 'unavailable' }
      }
    })
  }

  async canUseDeviceKey(id: string): Promise<boolean> {
    const { lock } = await this.lockedFile(id)
    return lock.device && lock.deviceKey !== null && this.device.unprotect(lock.deviceKey) !== null
  }

  unlockWithRecovery(id: string, text: string): Promise<UnlockResult> {
    return this.exclusive(id, async () => {
      const file = await this.lockedFile(id)
      if (!file.lock.recovery) return { ok: false, reason: 'unavailable' }
      const key = openWithRecovery(file.lock.recovery, text, file.lock.cid)
      return key ? this.finishUnlock(file, key) : { ok: false, reason: 'wrong' }
    })
  }

  /** The file and key of a note that is unlocked right now. */
  private async unlocked(id: string): Promise<{ file: LockedFile; key: Buffer }> {
    const file = await this.lockedFile(id)
    const key = this.keys.get(id)
    if (!key) throw new Error('Note is locked')
    return { file, key }
  }

  changeCode(id: string, kind: LockKind, code: string, hint: string): Promise<Note> {
    return this.exclusive(id, async () => {
      const { file, key } = await this.unlocked(id)
      if (!codeIsValid(kind, code) || hintGivesAway(hint, code)) throw new Error('Invalid code')
      const next: LockedFile = { ...file, lock: { ...file.lock, kind, hint: cleanHint(hint), code: await wrapWithCode(key, code, file.lock.cid) } }
      await this.writeLocked(next)
      return this.decryptNote(next, key)
    })
  }

  updateLock(id: string, patch: Partial<Pick<NoteLock, 'device' | 'recovery' | 'showTitle'>>): Promise<{ note: Note; recoveryKey: string | null }> {
    return this.exclusive(id, async () => {
      const { file, key } = await this.unlocked(id)
      const lock = { ...file.lock }
      let recoveryKey: string | null = null
      if (typeof patch.device === 'boolean') {
        lock.device = patch.device && (await this.device.available())
        lock.deviceKey = lock.device ? this.device.protect(key) : null
      }
      if (patch.recovery === false) lock.recovery = null
      if (patch.recovery === true) {
        if (!this.hasRecoveryKey) recoveryKey = await this.newRecoveryKey()
        lock.recovery = sealToRecovery(key, this.lockState.recoveryPub!, lock.cid)
      }
      if (typeof patch.showTitle === 'boolean') lock.title = patch.showTitle ? this.decryptNote(file, key).title : null
      const next: LockedFile = { ...file, lock }
      await this.writeLocked(next)
      return { note: this.decryptNote(next, key), recoveryKey }
    })
  }

  removeLock(id: string): Promise<Note> {
    return this.exclusive(id, async () => {
      const { file, key } = await this.unlocked(id)
      const note: Note = { ...this.decryptNote(file, key), lock: null }
      const versions = await this.readVersions(id, { cid: file.lock.cid, key })
      if (versions.length) await this.writeVersions(id, versions)
      await this.writePlain(note)
      await fs.rm(this.path(id, 'locked'), { force: true })
      await fs.rm(this.versionsPath(id, 'locked'), { force: true })
      this.forgetKey(id)
      return note
    })
  }

  // ----- export, backup, import -----

  /** The text of a note, for exporting. A locked note must be unlocked. */
  async textOf(id: string): Promise<{ title: string; content: string }> {
    const found = await this.read(id)
    if (!found) throw new Error('Note not found')
    if (found.kind === 'plain') return found.note
    const key = this.keys.get(id)
    if (!key) throw new Error('Note is locked')
    return this.decryptNote(found.file, key)
  }

  async dump(): Promise<BackupData> {
    const items: BackupItem[] = []
    for (const { id } of await this.listNotes()) {
      const item = await this.exclusive(id, async (): Promise<BackupItem | null> => {
        const found = await this.read(id)
        if (found?.kind === 'plain') return { type: 'plain', note: found.note, versions: await this.readVersions(id) }
        if (found?.kind !== 'locked') return null
        const versions = (await readJson(this.versionsPath(id, 'locked'))) as { data?: unknown } | null
        // The device key only means something on this computer, so it stays here.
        const file = { ...found.file, lock: { ...found.file.lock, deviceKey: null } }
        return { type: 'locked', file, versions: typeof versions?.data === 'string' ? versions.data : null }
      })
      if (item) items.push(item)
    }
    return { items, library: await this.loadLibrary(), recoveryPub: this.lockState.recoveryPub }
  }

  /**
   * Adds the notes of a backup. Nothing that exists is overwritten: a note that is the same
   * is skipped, and one that has changed since is added next to the current one.
   */
  async restore(raw: { items?: unknown; library?: unknown; recoveryPub?: unknown }): Promise<{ added: number; skipped: number }> {
    if (!Array.isArray(raw.items)) throw new Error('Not a OnePad backup')
    let added = 0
    let skipped = 0
    for (const entry of raw.items as Record<string, any>[]) {
      try {
        const item: BackupItem =
          entry?.type === 'locked'
            ? { type: 'locked', file: sanitizeLocked(entry.file), versions: typeof entry.versions === 'string' ? entry.versions : null }
            : { type: 'plain', note: sanitizeNote(entry?.note), versions: cleanVersions(entry?.versions) }
        const incoming = item.type === 'locked' ? item.file : item.note
        const current = await this.read(incoming.id)
        if (current) {
          const here = current.kind === 'locked' ? current.file : current.note
          const sameText = current.kind === 'plain' && item.type === 'plain' && current.note.title === item.note.title && current.note.content === item.note.content
          if (here.updatedAt === incoming.updatedAt || sameText) {
            // Same note: at most bring it back from the trash.
            if (here.deletedAt !== null && incoming.deletedAt === null) {
              await this.updateMeta(incoming.id, { deletedAt: null })
              added++
            } else skipped++
            continue
          }
          incoming.id = randomUUID()
        }
        // The 30 days in the trash start again, so an old backup does not lose notes right after importing.
        if (incoming.deletedAt !== null) incoming.deletedAt = Date.now()
        await this.exclusive(incoming.id, async () => {
          if (item.type === 'locked') {
            if (item.versions) await writeAtomic(this.versionsPath(incoming.id, 'locked'), JSON.stringify({ data: item.versions }))
            await this.writeLocked(item.file)
          } else {
            if (item.versions.length) await this.writeVersions(incoming.id, item.versions)
            await this.writePlain(item.note)
          }
        })
        added++
      } catch (err) {
        console.error('Skipped a note in the backup', err)
        skipped++
      }
    }
    const mine = await this.loadLibrary()
    const theirs = sanitizeLibrary(raw.library)
    await this.saveLibrary({
      folders: [...mine.folders, ...theirs.folders.filter((f) => !mine.folders.some((m) => m.id === f.id))],
      order: [...new Set([...mine.order, ...theirs.order])]
    })
    // On a new computer the recovery key of the backup simply carries on.
    if (!this.lockState.recoveryPub && typeof raw.recoveryPub === 'string' && Buffer.from(raw.recoveryPub, 'base64').length === 32) {
      this.lockState.recoveryPub = raw.recoveryPub
      await this.saveLockState()
    }
    return { added, skipped }
  }

  // ----- folders & manual order -----

  async loadLibrary(): Promise<Library> {
    try {
      const library = sanitizeLibrary(await readJson(this.libraryFile))
      this.unread.delete(this.libraryFile)
      return library
    } catch (err) {
      if (isDiskError(err)) this.unread.add(this.libraryFile)
      else await this.quarantine(this.libraryFile)
      return { folders: [], order: [] }
    }
  }

  async saveLibrary(raw: unknown): Promise<Library> {
    const library = sanitizeLibrary(raw)
    this.setAsideIfUnread(this.libraryFile)
    await queuedWrite(this.libraryFile, JSON.stringify(library, null, 2))
    return library
  }

  async loadSettings(): Promise<Settings> {
    try {
      return mergeSettings(DEFAULT_SETTINGS, await readJson(this.settingsFile))
    } catch (err) {
      if (isDiskError(err)) this.unread.add(this.settingsFile)
      else await this.quarantine(this.settingsFile)
      return { ...DEFAULT_SETTINGS }
    }
  }

  saveSettings(settings: Settings): Promise<void> {
    this.setAsideIfUnread(this.settingsFile)
    return queuedWrite(this.settingsFile, JSON.stringify(settings, null, 2))
  }

  saveSettingsSync(settings: Settings): void {
    this.setAsideIfUnread(this.settingsFile)
    writeAtomicSync(this.settingsFile, JSON.stringify(settings, null, 2))
  }
}
