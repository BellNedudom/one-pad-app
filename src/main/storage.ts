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
//   folders/<id>.lock     the lock of a locked folder. Without this file its notes cannot be opened.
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
  FolderLock,
  FolderUnlockResult,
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
  UnlockFailure,
  UnlockResult,
  UnlockWay
} from '../shared/types'
import { HINT_MAX, hintGivesAway, PASSWORD_MIN, PIN_MAX, PIN_MIN, QUICK_SHORTCUTS, RELOCK_CHOICES } from '../shared/types'
import {
  createRecoveryKey,
  decrypt,
  encrypt,
  newCryptoId,
  newKey,
  openWithFolder,
  openWithRecovery,
  publicHalf,
  sealToFolder,
  sealToRecovery,
  unwrapWithCode,
  wrapWithCode,
  type CodeWrap,
  type SealedKey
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

/** A key, protected by a code and the ways back in. Used for notes and for folders. */
interface Guard {
  /** Random id that ties all encrypted parts together. */
  cid: string
  kind: LockKind
  /** Reminder shown in the code field. Readable by anyone. */
  hint: string | null
  code: CodeWrap
  recovery: SealedKey | null
  device: boolean
  /** The key protected by the operating system of this computer. */
  deviceKey: string | null
}

/** A note with a code of its own. */
interface OwnLock extends Guard {
  version: 1
  /** Shown on the card, or null to keep the title secret. */
  title: string | null
}

/** A note that is encrypted because it is in a locked folder (always the one in its folderId). */
interface InFolderLock {
  version: 2
  cid: string
  /** The note key, sealed to the folder. */
  key: SealedKey
}

/** The lock of a folder. What it guards is the private half of `pub`. */
interface FolderFile extends Guard {
  version: 1
  id: string
  pub: string
}

/** How a locked note looks on disk. Everything here is readable by anyone, except `data`. */
interface LockedFile<L = OwnLock | InFolderLock> extends NoteMeta {
  id: string
  createdAt: number
  updatedAt: number
  lock: L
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
  folderLocks: FolderFile[]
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
const isSealedKey = (v: any): v is SealedKey =>
  !!v && typeof v.pub === 'string' && typeof v.eph === 'string' && typeof v.box === 'string'

function readGuard(lock: Record<string, any>): Guard {
  if (!/^[0-9a-f]{32}$/.test(str(lock.cid)) || !isCodeWrap(lock.code)) throw new Error('Invalid lock')
  return {
    cid: lock.cid,
    kind: lock.kind === 'password' ? 'password' : 'pin',
    hint: cleanHint(lock.hint),
    code: lock.code,
    recovery: isSealedKey(lock.recovery) ? lock.recovery : null,
    device: lock.device === true,
    deviceKey: typeof lock.deviceKey === 'string' ? lock.deviceKey : null
  }
}

/** Validates the lock of a folder (from disk or from a backup). */
function sanitizeFolderFile(raw: unknown): FolderFile {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  if (f.version !== 1 || !NOTE_ID.test(str(f.id)) || Buffer.from(str(f.pub), 'base64').length !== 32) throw new Error('Invalid folder lock')
  return { version: 1, id: f.id, ...readGuard(f), pub: f.pub }
}

/** Validates a locked note file (from disk or from a backup). */
export function sanitizeLocked(raw: unknown): LockedFile {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const lock = n.lock ?? {}
  if (!NOTE_ID.test(str(n.id))) throw new Error('Invalid note id')
  if (typeof n.data !== 'string') throw new Error('Invalid locked note')
  const now = Date.now()
  const rest = { id: n.id as string, createdAt: num(n.createdAt, now), updatedAt: num(n.updatedAt, now), ...readMeta(n), data: n.data as string }
  if (lock.version === 1) return { ...rest, lock: { version: 1, ...readGuard(lock), title: typeof lock.title === 'string' ? lock.title.slice(0, 2000) : null } }
  if (lock.version !== 2 || !rest.folderId || !/^[0-9a-f]{32}$/.test(str(lock.cid)) || !isSealedKey(lock.key)) throw new Error('Invalid locked note')
  return { ...rest, lock: { version: 2, cid: lock.cid, key: lock.key } }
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
    return [{ id, name: str(f?.name).trim().slice(0, 60), createdAt: num(f?.createdAt, Date.now()), lock: null, ...(f?.removed === true && { removed: true }) }]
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
/** What opens the encrypted parts of a note. */
type Secret = { cid: string; key: Buffer }

/** Runs a job for every item, a few at a time. Returns the items that failed. */
async function forEach<T>(items: T[], job: (item: T) => Promise<unknown>): Promise<T[]> {
  const failed: T[] = []
  for (let i = 0; i < items.length; i += 8) {
    const part = items.slice(i, i + 8)
    const results = await Promise.allSettled(part.map(job))
    results.forEach((r, j) => {
      if (r.status === 'fulfilled') return
      console.error(r.reason)
      failed.push(part[j])
    })
  }
  return failed
}

export class Store {
  readonly root: string
  private notesDir: string
  private versionsDir: string
  private foldersDir: string
  private settingsFile: string
  private libraryFile: string
  private lockFile: string
  private device: DeviceKeys
  private locks = new Map<string, Promise<unknown>>()
  /** Keys of the notes that are unlocked right now. Only ever kept in memory. */
  private keys = new Map<string, Buffer>()
  /** The locks of all locked folders, and the keys of those that are unlocked right now (only in memory). */
  private folders = new Map<string, FolderFile>()
  private folderKeys = new Map<string, Buffer>()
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
    this.foldersDir = join(root, 'folders')
    this.settingsFile = join(root, 'settings.json')
    this.libraryFile = join(root, 'library.json')
    this.lockFile = join(root, 'lock.json')
  }

  async init(): Promise<void> {
    await fs.mkdir(this.notesDir, { recursive: true })
    await fs.mkdir(this.versionsDir, { recursive: true })
    await fs.mkdir(this.foldersDir, { recursive: true })
    // Leftover temp files mean a save was interrupted; the real file is intact, so drop them.
    for (const dir of [this.root, this.notesDir, this.versionsDir, this.foldersDir]) {
      for (const name of await fs.readdir(dir)) {
        if (name.endsWith('.tmp')) await fs.rm(join(dir, name), { force: true }).catch(() => {})
      }
    }
    await this.finishInterruptedLocks()
    await this.loadFolderLocks()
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

  private async loadFolderLocks(): Promise<void> {
    for (const name of await fs.readdir(this.foldersDir)) {
      if (!name.endsWith('.lock')) continue
      try {
        const file = sanitizeFolderFile(await readJson(join(this.foldersDir, name)))
        this.folders.set(file.id, file)
      } catch (err) {
        // Starting without this lock would save new notes of the folder unencrypted: better not to start.
        if (isDiskError(err)) throw err
        console.error('Damaged folder lock', name, err) // stays where it is, and is never overwritten
      }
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

  /** The key of a note, if the note (or the locked folder it belongs to) is unlocked right now. */
  private keyOf(file: LockedFile): Buffer | null {
    if (file.lock.version === 1) return this.keys.get(file.id) ?? null
    const folderKey = this.folderKeys.get(file.folderId!)
    return folderKey ? openWithFolder(file.lock.key, folderKey, file.lock.cid) : null
  }

  private secretOf(file: LockedFile): Secret {
    const key = this.keyOf(file)
    if (!key) throw new Error('Note is locked')
    return { cid: file.lock.cid, key }
  }

  /** What the overview gets: readable while the note is unlocked, without its text and secret title otherwise. */
  private present(file: LockedFile): Note {
    const { folderId, lock } = file
    // In a folder that is locked, not even the title of a note with its own lock is shown.
    if (folderId && this.folders.has(folderId) && !this.folderKeys.has(folderId)) return this.describe(file)
    const key = this.keyOf(file)
    if (key) return this.decryptNote(file, key)
    return { ...this.describe(file), title: (lock.version === 1 && lock.title) || '' }
  }

  private describe(file: LockedFile): Note {
    const { lock, data: _data, ...rest } = file
    if (lock.version === 2) {
      const byFolder: NoteLock = { kind: 'pin', hint: null, device: false, recovery: false, showTitle: false, byFolder: true, open: false }
      return { ...rest, title: '', content: '', lock: byFolder }
    }
    const info: NoteLock = {
      kind: lock.kind,
      hint: lock.hint,
      device: lock.device,
      recovery: lock.recovery !== null,
      showTitle: lock.title !== null,
      byFolder: false,
      open: false
    }
    return { ...rest, title: '', content: '', lock: info }
  }

  private decryptNote(file: LockedFile, key: Buffer): Note {
    const text = JSON.parse(decrypt(key, file.data, `${file.lock.cid}:note`).toString('utf8'))
    const note = this.describe(file)
    return { ...note, title: str(text.title), content: str(text.content), lock: file.lock.version === 1 ? { ...note.lock!, open: true } : null }
  }

  private encryptText = (cid: string, key: Buffer, title: string, content: string) =>
    encrypt(key, JSON.stringify({ title, content }), `${cid}:note`)

  /**
   * Writes a note that has no lock of its own: encrypted if its folder is locked, readable
   * otherwise. `from` is how it is on disk now; its old versions change form together with it.
   */
  private async writeUnlocked(note: Note, from: OnDisk | null): Promise<Note> {
    const { id } = note
    const before = from?.kind === 'locked' ? from.file : null
    const folder = note.folderId ? this.folders.get(note.folderId) : undefined
    if (!folder) {
      const plain: Note = { ...note, lock: null }
      if (before) {
        const versions = await this.readVersions(id, this.secretOf(before))
        if (versions.length) await this.writeVersions(id, versions)
      }
      await this.writePlain(plain)
      if (before) {
        await fs.rm(this.path(id, 'locked'), { force: true })
        await fs.rm(this.versionsPath(id, 'locked'), { force: true })
      }
      return plain
    }

    const secret = before ? this.secretOf(before) : { cid: newCryptoId(), key: newKey() }
    const { cid, key } = secret
    const same = before?.lock.version === 2 && before.lock.key.pub === folder.pub ? before.lock : null
    const file: LockedFile = {
      id,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      ...readMeta({ ...note }),
      lock: same ?? { version: 2, cid, key: sealToFolder(key, folder.pub, cid) },
      data: this.encryptText(cid, key, note.title, note.content)
    }
    if (from?.kind === 'plain') {
      const versions = await this.readVersions(id)
      if (versions.length) await this.writeVersions(id, versions, secret)
    }
    await this.writeLocked(file)
    if (from?.kind === 'plain') await this.removeReadable(note, key)
    return this.present(file)
  }

  /** Removes the readable files of a note, once the encrypted one is proven to open. */
  private async removeReadable(note: Note, key: Buffer): Promise<void> {
    const check = this.decryptNote(sanitizeLocked(await readJson(this.path(note.id, 'locked'))), key)
    if (check.title !== note.title || check.content !== note.content) throw new Error('Encryption check failed')
    await fs.rm(this.path(note.id, 'json'), { force: true })
    await fs.rm(this.versionsPath(note.id, 'json'), { force: true })
  }

  /** Encrypts a readable note that is in a locked folder. */
  private seal(id: string): Promise<void> {
    return this.exclusive(id, async () => {
      const found = await this.read(id)
      if (found?.kind === 'plain' && found.note.folderId && this.folders.has(found.note.folderId)) await this.writeUnlocked(found.note, found)
    })
  }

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
          let found = (await this.read(id, lockedIds.has(id))) ?? (await this.read(id))
          if (found?.kind === 'plain' && found.note.folderId && this.folders.has(found.note.folderId)) {
            // Locking its folder was interrupted before it got to this note.
            await this.seal(id).catch((err) => console.error('Could not encrypt', id, err))
            found = await this.read(id)
          }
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
        const { file } = old
        const secret = this.secretOf(file)
        const { key } = secret
        await this.keepVersion(this.decryptNote(file, key), note, options.snapshot === true, secret)
        if (file.lock.version === 2) return this.writeUnlocked(note, old)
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
      return this.writeUnlocked(note, old)
    })
  }

  updateMeta(id: string, patch: unknown): Promise<Note> {
    return this.exclusive(id, async () => {
      const old = await this.read(id)
      if (!old) throw new Error('Note not found')
      const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
      if (old.kind === 'locked') {
        const file: LockedFile = { ...old.file, ...readMeta({ ...old.file, ...p }) }
        // Taken out of its locked folder: not encrypted any more, or sealed to the other folder.
        if (file.lock.version === 2 && file.folderId !== old.file.folderId) {
          return this.writeUnlocked({ ...this.decryptNote(old.file, this.secretOf(old.file).key), ...readMeta({ ...file }) }, old)
        }
        await this.writeLocked(file)
        return this.present(file)
      }
      return this.writeUnlocked({ ...old.note, ...readMeta({ ...old.note, ...p }) }, old)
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
    return this.readVersions(id, this.secretOf(found.file))
  }

  private async readVersions(id: string, secret?: Secret): Promise<NoteVersion[]> {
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

  private writeVersions(id: string, versions: NoteVersion[], secret?: Secret): Promise<void> {
    const json = JSON.stringify(versions)
    return secret
      ? writeAtomic(this.versionsPath(id, 'locked'), JSON.stringify({ data: encrypt(secret.key, json, `${secret.cid}:versions`) }))
      : writeAtomic(this.versionsPath(id, 'json'), json)
  }

  /** Keeps the text that is about to be replaced, if it is worth keeping. */
  private async keepVersion(old: Note, next: Note, force: boolean, secret?: Secret): Promise<void> {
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
    await Promise.all([...this.folderKeys.keys()].map((id) => this.relockFolder(id)))
  }

  /** Makes a new recovery key. Notes that are locked already switch to it when next unlocked. */
  async newRecoveryKey(): Promise<string> {
    const { text, pub } = createRecoveryKey()
    if (this.lockState.recoveryPub) this.lockState.oldRecoveryPubs.push(this.lockState.recoveryPub)
    this.lockState.recoveryPub = pub
    await this.saveLockState()
    return text
  }

  /** Protects a new key with the chosen code and ways back in. */
  private async makeGuard(key: Buffer, cid: string, options: Omit<LockOptions, 'showTitle'>): Promise<{ guard: Guard; recoveryKey: string | null }> {
    if (!codeIsValid(options.kind, options.code) || hintGivesAway(options.hint, options.code)) throw new Error('Invalid code')
    const recoveryKey = options.recovery && !this.hasRecoveryKey ? await this.newRecoveryKey() : null
    const device = options.device && (await this.device.available())
    const guard: Guard = {
      cid,
      kind: options.kind,
      hint: cleanHint(options.hint),
      code: await wrapWithCode(key, options.code, cid),
      recovery: options.recovery ? sealToRecovery(key, this.lockState.recoveryPub!, cid) : null,
      device,
      deviceKey: device ? this.device.protect(key) : null
    }
    return { guard, recoveryKey }
  }

  /** Gets the key out of a guard. `id` counts the wrong attempts. The caller checks "device" with the operating system first. */
  private async openGuard(id: string, guard: Guard, way: UnlockWay): Promise<{ ok: true; key: Buffer } | UnlockFailure> {
    if ('device' in way) {
      const key = guard.device && guard.deviceKey ? this.device.unprotect(guard.deviceKey) : null
      return key ? { ok: true, key } : { ok: false, reason: 'unavailable' }
    }
    if ('recovery' in way) {
      if (!guard.recovery) return { ok: false, reason: 'unavailable' }
      const key = openWithRecovery(guard.recovery, way.recovery, guard.cid)
      return key ? { ok: true, key } : { ok: false, reason: 'wrong' }
    }
    const tries = this.lockState.attempts[id] ?? { count: 0, until: 0 }
    const wait = Math.ceil((tries.until - Date.now()) / 1000)
    if (wait > 0) return { ok: false, reason: 'wait', seconds: Math.min(wait, 900) }
    const key = await unwrapWithCode(guard.code, way.code, guard.cid)
    if (key) return { ok: true, key }
    // After 5 wrong codes: wait 30 s, then 1 min, 2 min… up to 15 minutes.
    const count = tries.count + 1
    const seconds = count < FREE_ATTEMPTS ? 0 : Math.min(900, 30 * 2 ** (count - FREE_ATTEMPTS))
    this.lockState.attempts[id] = { count, until: seconds ? Date.now() + seconds * 1000 : 0 }
    await this.saveLockState()
    return seconds ? { ok: false, reason: 'wait', seconds } : { ok: false, reason: 'wrong' }
  }

  /** After getting in, by whichever way: bring the other ways in up to date. Returns null if nothing changed. */
  private async refreshGuard(id: string, guard: Guard, key: Buffer): Promise<Pick<Guard, 'deviceKey' | 'recovery'> | null> {
    if (this.lockState.attempts[id]) {
      delete this.lockState.attempts[id]
      await this.saveLockState()
    }
    let { deviceKey, recovery } = guard
    // Something that came from another computer (backup) gets this computer's protection now.
    if (guard.device && (!deviceKey || !this.device.unprotect(deviceKey)) && (await this.device.available())) deviceKey = this.device.protect(key)
    const { recoveryPub, oldRecoveryPubs } = this.lockState
    if (recovery && recoveryPub && oldRecoveryPubs.includes(recovery.pub)) recovery = sealToRecovery(key, recoveryPub, guard.cid)
    return deviceKey !== guard.deviceKey || recovery !== guard.recovery ? { deviceKey, recovery } : null
  }

  private async newCode(guard: Guard, key: Buffer, kind: LockKind, code: string, hint: string): Promise<Pick<Guard, 'kind' | 'hint' | 'code'>> {
    if (!codeIsValid(kind, code) || hintGivesAway(hint, code)) throw new Error('Invalid code')
    return { kind, hint: cleanHint(hint), code: await wrapWithCode(key, code, guard.cid) }
  }

  /** Turns the ways back in on or off. */
  private async changeWays(guard: Guard, key: Buffer, patch: { device?: unknown; recovery?: unknown }) {
    let { device, deviceKey, recovery } = guard
    let recoveryKey: string | null = null
    if (typeof patch.device === 'boolean') {
      device = patch.device && (await this.device.available())
      deviceKey = device ? this.device.protect(key) : null
    }
    if (patch.recovery === false) recovery = null
    if (patch.recovery === true) {
      if (!this.hasRecoveryKey) recoveryKey = await this.newRecoveryKey()
      recovery = sealToRecovery(key, this.lockState.recoveryPub!, guard.cid)
    }
    return { ways: { device, deviceKey, recovery }, recoveryKey }
  }

  lockNote(id: string, options: LockOptions): Promise<{ note: Note; recoveryKey: string | null }> {
    return this.exclusive(id, async () => {
      const found = await this.read(id)
      if (!found || (found.kind === 'locked' && found.file.lock.version === 1)) throw new Error('Nothing to lock')
      // In a locked folder the note is encrypted already: it keeps its key and gets a code of its own.
      const before = found.kind === 'locked' ? found.file : null
      const secret = before ? this.secretOf(before) : { cid: newCryptoId(), key: newKey() }
      const { cid, key } = secret
      const note = found.kind === 'plain' ? found.note : this.decryptNote(found.file, key)
      const { guard, recoveryKey } = await this.makeGuard(key, cid, options)
      const file: LockedFile = {
        id,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        ...readMeta({ ...note }),
        lock: { version: 1, ...guard, title: options.showTitle ? note.title : null },
        data: this.encryptText(cid, key, note.title, note.content)
      }
      // Encrypted files first, and proven readable, before the readable ones are removed.
      if (!before) {
        const versions = await this.readVersions(id)
        if (versions.length) await this.writeVersions(id, versions, secret)
      }
      await this.writeLocked(file)
      await this.removeReadable(note, key)
      this.rememberKey(id, key)
      return { note: this.decryptNote(file, key), recoveryKey }
    })
  }

  /** A note with a lock of its own. */
  private async ownLocked(id: string): Promise<LockedFile<OwnLock>> {
    const found = await this.read(id)
    if (found?.kind !== 'locked' || found.file.lock.version !== 1) throw new Error('Note is not locked')
    return found.file as LockedFile<OwnLock>
  }

  /** For `{ device: true }` the caller must have checked the user with the operating system first. */
  unlockNote(id: string, way: UnlockWay): Promise<UnlockResult> {
    return this.exclusive(id, async () => {
      const file = await this.ownLocked(id)
      const opened = await this.openGuard(id, file.lock, way)
      if (!opened.ok) return opened
      const { key } = opened
      let note: Note
      try {
        note = this.decryptNote(file, key)
      } catch (err) {
        if ('device' in way) return { ok: false, reason: 'unavailable' }
        throw err
      }
      this.rememberKey(id, key)
      const fresh = await this.refreshGuard(id, file.lock, key)
      if (fresh) await this.writeLocked({ ...file, lock: { ...file.lock, ...fresh } })
      return { ok: true, note }
    })
  }

  /** Whether "forgot code" can use the operating system for this note or folder. */
  async canUseDeviceKey(id: string): Promise<boolean> {
    const guard = this.folders.get(id) ?? (await this.ownLocked(id)).lock
    return guard.device && guard.deviceKey !== null && this.device.unprotect(guard.deviceKey) !== null
  }

  changeCode(id: string, kind: LockKind, code: string, hint: string): Promise<Note> {
    return this.exclusive(id, async () => {
      const file = await this.ownLocked(id)
      const { key } = this.secretOf(file)
      const next: LockedFile = { ...file, lock: { ...file.lock, ...(await this.newCode(file.lock, key, kind, code, hint)) } }
      await this.writeLocked(next)
      return this.decryptNote(next, key)
    })
  }

  updateLock(id: string, patch: Partial<Pick<NoteLock, 'device' | 'recovery' | 'showTitle'>>): Promise<{ note: Note; recoveryKey: string | null }> {
    return this.exclusive(id, async () => {
      const file = await this.ownLocked(id)
      const { key } = this.secretOf(file)
      const { ways, recoveryKey } = await this.changeWays(file.lock, key, patch)
      let { title } = file.lock
      if (typeof patch.showTitle === 'boolean') title = patch.showTitle ? this.decryptNote(file, key).title : null
      const next: LockedFile = { ...file, lock: { ...file.lock, ...ways, title } }
      await this.writeLocked(next)
      return { note: this.decryptNote(next, key), recoveryKey }
    })
  }

  /** Takes the code off a note. In a locked folder it stays encrypted, together with the folder. */
  removeLock(id: string): Promise<Note> {
    return this.exclusive(id, async () => {
      const file = await this.ownLocked(id)
      const note = await this.writeUnlocked(this.decryptNote(file, this.secretOf(file).key), { kind: 'locked', file })
      this.forgetKey(id)
      return note
    })
  }

  // ----- locked folders -----

  private folderLockPath(id: string): string {
    if (!NOTE_ID.test(id)) throw new Error('Invalid folder id')
    return join(this.foldersDir, `${id}.lock`)
  }

  private async writeFolderLock(file: FolderFile): Promise<void> {
    await writeAtomic(this.folderLockPath(file.id), JSON.stringify(file, null, 2))
    this.folders.set(file.id, file)
  }

  /** The lock and key of a folder that is unlocked right now. */
  private openFolder(id: string): { file: FolderFile; key: Buffer } {
    const file = this.folders.get(id)
    const key = this.folderKeys.get(id)
    if (!file || !key) throw new Error('Folder is locked')
    return { file, key }
  }

  private forgetFolderKey(id: string): void {
    this.folderKeys.get(id)?.fill(0)
    this.folderKeys.delete(id)
  }

  /** All notes of a folder, also the ones in the trash. With `all`, a file that cannot be read right now is an error. */
  private async notesIn(folderId: string, all = false): Promise<OnDisk[]> {
    const ids = new Set((await fs.readdir(this.notesDir)).flatMap((name) => /^(.+)\.(?:json|locked)$/.exec(name)?.[1] ?? []).filter((id) => NOTE_ID.test(id)))
    const found = await Promise.all(
      [...ids].map((id) =>
        this.read(id).catch((err) => {
          if (all && isDiskError(err)) throw err
          return null
        })
      )
    )
    return found.filter((x): x is OnDisk => x !== null && (x.kind === 'plain' ? x.note : x.file).folderId === folderId)
  }

  private async presentFolder(folderId: string): Promise<Note[]> {
    return (await this.notesIn(folderId)).map((x) => {
      if (x.kind === 'plain') return x.note
      try {
        return this.present(x.file)
      } catch (err) {
        console.error('Could not read note', x.file.id, err)
        return this.describe(x.file)
      }
    })
  }

  private async sealFolder(id: string): Promise<void> {
    const readable = (await this.notesIn(id)).flatMap((x) => (x.kind === 'plain' ? [x.note.id] : []))
    const failed = await forEach(readable, (noteId) => this.seal(noteId))
    // Whatever still fails is tried again the next time the notes are listed.
    if (failed.length) await forEach(failed, (noteId) => this.seal(noteId))
  }

  /** Locks a folder and encrypts everything in it. Nothing in it can be read until it is unlocked. */
  lockFolder(id: string, options: Omit<LockOptions, 'showTitle'>): Promise<{ notes: Note[]; recoveryKey: string | null }> {
    return this.exclusive(`folder ${id}`, async () => {
      const path = this.folderLockPath(id)
      // Never replace a lock, not even a damaged one: the notes in the folder may depend on it.
      const exists = await fs.stat(path).then(() => true, (err) => !isMissing(err))
      if (this.folders.has(id) || exists) throw new Error('Nothing to lock')
      const key = newKey()
      const { guard, recoveryKey } = await this.makeGuard(key, newCryptoId(), options)
      const draft: FolderFile = { version: 1, id, ...guard, pub: publicHalf(key) }
      await writeAtomic(path, JSON.stringify(draft, null, 2))
      // Prove that the code opens the lock on disk before any note depends on it.
      const file = sanitizeFolderFile(await readJson(path))
      const check = await unwrapWithCode(file.code, options.code, file.cid)
      if (!check?.equals(key) || publicHalf(check) !== file.pub) {
        await fs.rm(path, { force: true })
        throw new Error('Encryption check failed')
      }
      key.fill(0)
      check.fill(0)
      this.folders.set(id, file)
      await this.sealFolder(id)
      return { notes: await this.presentFolder(id), recoveryKey }
    })
  }

  /** For `{ device: true }` the caller must have checked the user with the operating system first. */
  unlockFolder(id: string, way: UnlockWay): Promise<FolderUnlockResult> {
    return this.exclusive(`folder ${id}`, async () => {
      const file = this.folders.get(id)
      if (!file) throw new Error('Folder is not locked')
      const opened = await this.openGuard(id, file, way)
      if (!opened.ok) return opened
      const { key } = opened
      if (publicHalf(key) !== file.pub) return { ok: false, reason: 'unavailable' }
      this.folderKeys.set(id, key)
      const fresh = await this.refreshGuard(id, file, key)
      if (fresh) await this.writeFolderLock({ ...file, ...fresh })
      return { ok: true, notes: await this.presentFolder(id) }
    })
  }

  /** Forgets the key of a folder, after any save that is still running. */
  async relockFolder(id: string): Promise<void> {
    await Promise.allSettled([...this.locks.values()])
    this.forgetFolderKey(id)
  }

  changeFolderCode(id: string, kind: LockKind, code: string, hint: string): Promise<void> {
    return this.exclusive(`folder ${id}`, async () => {
      const { file, key } = this.openFolder(id)
      await this.writeFolderLock({ ...file, ...(await this.newCode(file, key, kind, code, hint)) })
    })
  }

  updateFolderLock(id: string, patch: Partial<Pick<FolderLock, 'device' | 'recovery'>>): Promise<{ recoveryKey: string | null }> {
    return this.exclusive(`folder ${id}`, async () => {
      const { file, key } = this.openFolder(id)
      const { ways, recoveryKey } = await this.changeWays(file, key, patch)
      await this.writeFolderLock({ ...file, ...ways })
      return { recoveryKey }
    })
  }

  /** Turns the notes of a folder back into normal ones. The lock itself goes last, when nothing needs it any more. */
  removeFolderLock(id: string): Promise<Note[]> {
    return this.exclusive(`folder ${id}`, async () => {
      const { file } = this.openFolder(id)
      const sealed = async () => (await this.notesIn(id, true)).flatMap((x) => (x.kind === 'locked' && x.file.lock.version === 2 ? [x.file.id] : []))
      const open = (noteId: string) =>
        this.exclusive(noteId, async () => {
          const found = await this.read(noteId)
          if (found?.kind !== 'locked' || found.file.lock.version !== 2 || found.file.folderId !== id) return
          await this.writeUnlocked(this.decryptNote(found.file, this.secretOf(found.file).key), found)
        })
      this.folders.delete(id) // from now on, notes saved into this folder are normal notes
      try {
        await forEach(await sealed(), open)
        if ((await sealed()).length) throw new Error('Some notes could not be decrypted')
        await fs.rm(this.folderLockPath(id), { force: true })
      } catch (err) {
        this.folders.set(id, file)
        await this.sealFolder(id)
        throw err
      }
      this.forgetFolderKey(id)
      return this.presentFolder(id)
    })
  }

  // ----- export, backup, import -----

  /** The text of a note, for exporting. A locked note must be unlocked. */
  async textOf(id: string): Promise<{ title: string; content: string }> {
    const found = await this.read(id)
    if (!found) throw new Error('Note not found')
    if (found.kind === 'plain') return found.note
    return this.decryptNote(found.file, this.secretOf(found.file).key)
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
        const { lock } = found.file
        const file: LockedFile = { ...found.file, lock: lock.version === 1 ? { ...lock, deviceKey: null } : lock }
        return { type: 'locked', file, versions: typeof versions?.data === 'string' ? versions.data : null }
      })
      if (item) items.push(item)
    }
    const folderLocks = [...this.folders.values()].map((f) => ({ ...f, deviceKey: null }))
    return { items, library: await this.readLibrary(), folderLocks, recoveryPub: this.lockState.recoveryPub }
  }

  /**
   * Adds the notes of a backup. Nothing that exists is overwritten: a note that is the same
   * is skipped, and one that has changed since is added next to the current one.
   */
  async restore(raw: { items?: unknown; library?: unknown; folderLocks?: unknown; recoveryPub?: unknown }): Promise<{ added: number; skipped: number }> {
    if (!Array.isArray(raw.items)) throw new Error('Not a OnePad backup')
    const mine = await this.readLibrary()
    const theirs = sanitizeLibrary(raw.library)
    const theirLocks = new Map<string, FolderFile>()
    for (const f of Array.isArray(raw.folderLocks) ? raw.folderLocks : []) {
      try {
        const file = sanitizeFolderFile(f)
        theirLocks.set(file.id, file)
      } catch (err) {
        console.error('Skipped a folder lock in the backup', err)
      }
    }
    /** Where the notes of a locked folder in the backup go. Its lock is added when the first note needs it. */
    const places = new Map<string, string>()
    const placeFor = async (id: string): Promise<string> => {
      const known = places.get(id)
      if (known) return known
      const lock = theirLocks.get(id)
      if (!lock) throw new Error('The folder lock is missing')
      let to = id
      if (this.folders.get(id)?.pub !== lock.pub) {
        // The folder here has another lock, or none: leave it alone and add the one of the backup next to it.
        if (this.folders.has(id) || mine.folders.some((f) => f.id === id)) to = randomUUID()
        await this.writeFolderLock({ ...lock, id: to })
      }
      places.set(id, to)
      return to
    }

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
        if (item.type === 'locked' && item.file.lock.version === 2) item.file.folderId = await placeFor(item.file.folderId!)
        await this.exclusive(incoming.id, async () => {
          if (item.type === 'locked') {
            if (item.versions) await writeAtomic(this.versionsPath(incoming.id, 'locked'), JSON.stringify({ data: item.versions }))
            await this.writeLocked(item.file)
          } else {
            if (item.versions.length) await this.writeVersions(incoming.id, item.versions)
            await this.writeUnlocked(item.note, { kind: 'plain', note: item.note })
          }
        })
        added++
      } catch (err) {
        console.error('Skipped a note in the backup', err)
        skipped++
      }
    }
    const moved = [...places].filter(([from, to]) => from !== to)
    await this.saveLibrary({
      folders: [
        ...mine.folders,
        ...theirs.folders.filter((f) => !mine.folders.some((m) => m.id === f.id)),
        ...moved.map(([from, to]) => ({ name: '', ...theirs.folders.find((f) => f.id === from), id: to }))
      ],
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

  private folderLock(id: string): FolderLock | null {
    const f = this.folders.get(id)
    return f ? { kind: f.kind, hint: f.hint, device: f.device, recovery: f.recovery !== null, open: this.folderKeys.has(id) } : null
  }

  /** The library for the UI: with what it may know about the locks. */
  private withLocks(library: Library): Library {
    const folders = library.folders.map((f) => ({ ...f, lock: this.folderLock(f.id) }))
    // Every locked folder can be reached, whatever happened to library.json.
    for (const id of this.folders.keys()) {
      if (!folders.some((f) => f.id === id)) folders.push({ id, name: '', createdAt: Date.now(), lock: this.folderLock(id) })
    }
    return { ...library, folders }
  }

  async loadLibrary(): Promise<Library> {
    return this.withLocks(await this.readLibrary())
  }

  private async readLibrary(): Promise<Library> {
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
    const folders = library.folders.map(({ lock: _none, ...f }) => f)
    await queuedWrite(this.libraryFile, JSON.stringify({ folders, order: library.order }, null, 2))
    return this.withLocks(library)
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
