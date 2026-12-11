// Top-level app: loads data, switches between the overview and the editor,
// handles keyboard shortcuts and the "close window" flow.
import { AnimatePresence, MotionConfig, motion, type Variants } from 'motion/react'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { COLOR_IDS, MAX_TAGS } from '../../shared/types'
import type { AppInfo, ExportFormat, Folder, Library, LockOptions, MenuCommand, Note, NoteMeta, SaveOptions, Settings } from '../../shared/types'
import { DropZone } from './components/DropZone'
import { Editor, type EditorHandle } from './components/Editor'
import { Home } from './components/Home'
import { NO_FILTER, type Filter } from './components/Labels'
import { folderTarget, ManageLockSheet, noteTarget, RecoveryKeyDialog, SetLockSheet, UnlockSheet } from './components/Lock'
import { SelectionBar } from './components/SelectionBar'
import { SettingsSheet } from './components/SettingsSheet'
import { TagSheet } from './components/TagSheet'
import { Toast, useToast } from './components/Toast'
import { TrashView } from './components/TrashView'
import { UpdateBanner, useUpdateStatus } from './components/Updates'
import { readDrop } from './lib/dropFiles'
import { handleEscape, useEscape } from './lib/escape'
import { fontCss } from './lib/fonts'
import { I18nContext, STRINGS } from './lib/i18n'
import { buildItems, suggestFolderName } from './lib/library'
import { softSpring, spring } from './lib/motion'
import { isMac, isWin, modKey } from './lib/platform'
import { blankNote, conceal, isLocked, newId, noteMatches, redact, sortNotes } from './lib/text'

const api = window.onepad
/** Asked for while the screen is still being prepared, so it can show the notes right away. */
const firstData = Promise.all([api.getSettings(), api.listNotes(), api.getInfo(), api.getLibrary()])

/** Where the editor grows from / shrinks back to. */
interface Origin {
  top: number
  left: number
  right: number
  bottom: number
  radius: number
}

const rectOf = (el: Element | null | undefined, radius: number): Origin | null => {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, radius }
}

const toInset = (o: Origin | null) =>
  o
    ? `inset(${o.top}px ${window.innerWidth - o.right}px ${window.innerHeight - o.bottom}px ${o.left}px round ${o.radius}px)`
    : 'inset(10% 10% 10% 10% round 28px)'

const sheetVariants: Variants = {
  from: (o: Origin | null) => ({ clipPath: toInset(o), opacity: o ? 1 : 0 }),
  open: {
    clipPath: 'inset(0px 0px 0px 0px round 0px)',
    opacity: 1,
    transition: { clipPath: softSpring, opacity: { duration: 0.15 } }
  },
  to: (o: Origin | null) => ({
    clipPath: toInset(o),
    opacity: 0,
    transition: { clipPath: spring, opacity: { duration: 0.22, delay: 0.1 } }
  })
}

/** Locked, and not unlocked since OnePad was opened. */
const isShut = (f: Folder | undefined): boolean => !!f?.lock && !f.lock.open

interface OpenState {
  note: Note
  isNew: boolean
  origin: Origin | null
}

/** Letter-based key name that also works while a Thai keyboard layout is active. */
const keyOf = (e: KeyboardEvent) =>
  /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [notes, setNotes] = useState<Note[]>([])
  const [library, setLibrary] = useState<Library>({ folders: [], order: [] })
  /** The folder being shown, and whether to start by naming it. */
  const [place, setPlace] = useState<{ folderId: string | null; naming: boolean }>({ folderId: null, naming: false })
  const [open, setOpen] = useState<OpenState | null>(null)
  const [exitTarget, setExitTarget] = useState<Origin | null>(null)
  const [closingIds, setClosingIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  /** The locked note the user is trying to open, and the one getting a lock from the overview. */
  const [unlocking, setUnlocking] = useState<Note | null>(null)
  const [locking, setLocking] = useState<Note | null>(null)
  /** The locked folder the user is trying to open, and the one whose lock is being set up or changed. */
  const [unlockingFolder, setUnlockingFolder] = useState<{ id: string; naming: boolean } | null>(null)
  const [folderLockSheet, setFolderLockSheet] = useState<string | null>(null)
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)
  /** Notes chosen with "select", or null when not choosing. */
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null)
  /** Notes whose tags are being changed. */
  const [tagging, setTagging] = useState<string[] | null>(null)
  /** A locked note that has to be unlocked before exporting. */
  const [unlockRequest, setUnlockRequest] = useState<{ note: Note; done: (ok: boolean) => void } | null>(null)
  const update = useUpdateStatus()
  const recoveryShown = useRef(false)
  recoveryShown.current = recoveryKey !== null
  const [filter, setFilter] = useState<Filter>(NO_FILTER)
  const { toast, show: showToast, hide: hideToast } = useToast()
  const t = STRINGS[settings?.language ?? 'th']

  const editors = useRef(new Map<string, EditorHandle>())
  const openRef = useRef(open)
  openRef.current = open
  /** Always the newest notes, also before the screen has caught up. Change both through changeNotes. */
  const notesRef = useRef(notes)
  const changeNotes = useCallback((change: (prev: Note[]) => Note[]) => {
    notesRef.current = change(notesRef.current)
    setNotes(notesRef.current)
  }, [])
  const busy = useRef(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const fabRef = useRef<HTMLButtonElement>(null)

  const libraryRef = useRef(library)

  // ----- load -----
  useEffect(() => {
    void firstData.then(([s, n, i, l]) => {
      libraryRef.current = l
      setLibrary(l)
      setSettings(s)
      changeNotes(() => n)
      setInfo(i)
    })
    return api.onSettingsChanged(setSettings)
  }, [changeNotes])

  // ----- the quick note window -----
  const openNoteRef = useRef((_id: string) => {})
  useEffect(() => {
    const offs = [
      api.onNoteChanged((note) => putNote(note)),
      api.onNoteRemoved((id) => changeNotes((prev) => prev.filter((n) => n.id !== id))),
      api.onOpenNote((id) => openNoteRef.current(id))
    ]
    return () => offs.forEach((off) => off())
  }, [])
  const loaded = settings !== null
  useEffect(() => {
    if (loaded) void api.takePendingNote().then((id) => id && setTimeout(() => openNoteRef.current(id), 350))
  }, [loaded])

  // ----- apply appearance -----
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('platform-mac', isMac)
    root.classList.toggle('platform-win', isWin)
    root.classList.toggle('glass', !!info?.glass)
  }, [info])
  useEffect(() => {
    if (!settings) return
    document.documentElement.lang = settings.language
    document.documentElement.style.setProperty('--ui-font', fontCss(settings.fontFamily))
  }, [settings])

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => (s ? { ...s, ...patch } : s))
    api.updateSettings(patch).then(setSettings)
  }, [])

  // ----- notes on disk -----
  const putNote = useCallback(
    (note: Note) =>
      changeNotes((prev) => {
        const i = prev.findIndex((n) => n.id === note.id)
        if (i < 0) return [note, ...prev]
        const copy = prev.slice()
        copy[i] = note
        return copy
      }),
    [changeNotes]
  )

  const persist = useCallback(
    async (note: Note, options?: SaveOptions) => putNote(await api.saveNote(note, options)),
    [putNote]
  )
  /** Takes over newer copies of several notes. */
  const putNotes = (fresh: Note[]) => {
    const byId = new Map(fresh.map((n) => [n.id, n]))
    changeNotes((prev) => [...prev.map((n) => byId.get(n.id) ?? n), ...fresh.filter((n) => !prev.some((p) => p.id === n.id))])
  }
  const updateMeta = useCallback(
    async (id: string, patch: Partial<NoteMeta>) => putNote(await api.updateMeta(id, patch)),
    [putNote]
  )

  const remove = useCallback(async (id: string) => {
    await api.deleteNote(id)
    changeNotes((prev) => prev.filter((n) => n.id !== id))
  }, [changeNotes])

  /** Runs an action and tells the user if it failed. */
  const attempt = (job: Promise<unknown>) => job.catch((e) => (console.error(e), showToast({ text: t.actionFailed })))

  const restore = (id: string) => attempt(updateMeta(id, { deletedAt: null }).then(() => showToast({ text: t.restored })))
  const trash = (id: string) =>
    attempt(
      updateMeta(id, { deletedAt: Date.now() }).then(() =>
        showToast({ text: t.movedToTrash, action: { label: t.undoAction, onClick: () => void attempt(updateMeta(id, { deletedAt: null })) } })
      )
    )

  // ----- folders & manual order -----
  const changeLibrary = (change: (l: Library) => Library) => {
    const next = change(libraryRef.current)
    libraryRef.current = next
    setLibrary(next)
    return attempt(api.saveLibrary(next))
  }
  const findFolder = (id: string | null | undefined) => libraryRef.current.folders.find((f) => f.id === id)
  // Locking the folder that is being shown leaves it.
  const folder = library.folders.find((f) => f.id === place.folderId && !isShut(f)) ?? null
  const leaveFolder = () => setPlace({ folderId: null, naming: false })
  const openFolder = (id: string, naming = false) => {
    if (isShut(findFolder(id))) setUnlockingFolder({ id, naming })
    else setPlace({ folderId: id, naming })
  }

  const removeFolder = (id: string) =>
    changeLibrary((l) => ({ folders: l.folders.filter((f) => f.id !== id), order: l.order.filter((x) => x !== id) }))

  const moveToFolder = async (noteId: string, folderId: string | null) => {
    const note = notesRef.current.find((n) => n.id === noteId)
    const from = note?.folderId
    await attempt(updateMeta(noteId, { folderId }))
    if (note?.lock?.open && isShut(findFolder(folderId))) void api.relockNote(noteId)
    if (from && findFolder(from)?.lock) {
      const moved = notesRef.current.find((n) => n.id === noteId)
      if (moved && !moved.lock && moved.folderId !== from && !findFolder(moved.folderId)?.lock) showToast({ text: t.noLongerEncrypted })
      return // a locked folder stays, also when it is empty
    }
    // Like on a phone: a folder disappears when its last note is taken out.
    if (from && from !== folderId && !notesRef.current.some((n) => n.id !== noteId && n.folderId === from && n.deletedAt === null)) {
      await removeFolder(from)
      if (place.folderId === from) leaveFolder()
    }
  }

  const createFolder = async (name: string, noteIds: string[], inPlaceOf?: string) => {
    const created: Folder = { id: newId(), name, createdAt: Date.now(), lock: null }
    await changeLibrary((l) => {
      const at = inPlaceOf ? l.order.indexOf(inPlaceOf) : -1
      const order = l.order.slice()
      if (at >= 0) order.splice(at, 0, created.id)
      return { folders: [...l.folders, created], order }
    })
    for (const id of noteIds) await moveToFolder(id, created.id)
    openFolder(created.id, true)
  }

  const combine = async (noteId: string, targetId: string) => {
    if (libraryRef.current.folders.some((f) => f.id === targetId)) return moveToFolder(noteId, targetId)
    const dragged = notesRef.current.find((n) => n.id === noteId)
    const target = notesRef.current.find((n) => n.id === targetId)
    if (dragged && target) await createFolder(suggestFolderName(target, dragged, t), [targetId, noteId], targetId)
  }

  const ungroup = async (id: string) => {
    if (findFolder(id)?.lock) {
      try {
        await removeFolderLock(id)
      } catch (e) {
        console.error(e)
        return showToast({ text: t.actionFailed })
      }
    }
    for (const n of notesRef.current.filter((n) => n.folderId === id)) await attempt(updateMeta(n.id, { folderId: null }))
    await removeFolder(id)
  }

  // ----- locked folders -----
  const setFolderLocks = (lockOf: (f: Folder) => Folder['lock']) => {
    libraryRef.current = { ...libraryRef.current, folders: libraryRef.current.folders.map((f) => ({ ...f, lock: lockOf(f) })) }
    setLibrary(libraryRef.current)
  }
  /** Asks the main process how the folders are locked now. */
  const refreshFolderLocks = async () => {
    const { folders } = await api.getLibrary()
    setFolderLocks((f) => folders.find((x) => x.id === f.id)?.lock ?? null)
  }

  const lockFolder = async (id: string, options: LockOptions) => {
    const { notes: sealed, recoveryKey } = await api.lockFolder(id, options)
    if (recoveryKey) setRecoveryKey(recoveryKey)
    setFolderLockSheet(null)
    putNotes(sealed)
    await refreshFolderLocks()
    await relockFolders([id]) // also locks notes in it that have their own code
    showToast({ text: sealed.some((n) => !n.lock) ? t.folderPartlyLocked : t.folderLocked })
  }

  /** Forgets the keys of these folders and takes everything in them out of the overview. */
  const relockFolders = async (ids: string[]) => {
    const inside = (n: Note) => n.folderId !== null && ids.includes(n.folderId)
    const own = notesRef.current.filter((n) => inside(n) && n.lock?.open).map((n) => n.id)
    const hide = () => {
      setFolderLocks((f) => (f.lock && ids.includes(f.id) ? { ...f.lock, open: false } : f.lock))
      changeNotes((prev) => prev.map((n) => (inside(n) ? conceal(n) : n)))
    }
    hide()
    setPlace((p) => (p.folderId && ids.includes(p.folderId) ? { folderId: null, naming: false } : p))
    await attempt(Promise.all([...own.map((id) => api.relockNote(id)), ...ids.map((id) => api.relockFolder(id))]))
    hide() // a change that was still being saved may have brought the text back
  }

  const removeFolderLock = async (id: string) => {
    const readable = await api.removeFolderLock(id)
    setFolderLockSheet(null)
    putNotes(readable)
    await refreshFolderLocks()
  }

  /** Deletes a locked folder, also without its code. It comes back when one of its notes is restored. */
  const trashFolder = async (id: string) => {
    const ids = notesRef.current.filter((n) => n.folderId === id && n.deletedAt === null).map((n) => n.id)
    const setRemoved = (removed: boolean) => changeLibrary((l) => ({ ...l, folders: l.folders.map((f) => (f.id === id ? { ...f, removed } : f)) }))
    const setDeleted = (deletedAt: number | null) => attempt(Promise.all(ids.map((x) => updateMeta(x, { deletedAt }))))
    await setDeleted(Date.now())
    await setRemoved(true)
    if (place.folderId === id) leaveFolder()
    showToast({
      text: t.movedToTrash,
      action: { label: t.undoAction, onClick: () => void setRemoved(false).then(() => setDeleted(null)) }
    })
  }

  const reorder = (ids: string[]) => {
    // The first drag keeps everything else exactly where the current sorting had it.
    const current = (l: Library) => (settings && settings.sort !== 'manual' ? [...l.folders, ...sortNotes(liveNotes, settings.sort, t)].map((x) => x.id) : l.order)
    void changeLibrary((l) => ({ ...l, order: [...new Set([...ids, ...current(l)])] }))
    if (settings?.sort !== 'manual') {
      updateSettings({ sort: 'manual' })
      showToast({ text: t.switchedToManual })
    }
  }

  // ----- open / close the editor -----
  const fabOrigin = () => rectOf(fabRef.current, 28)

  /** Opened from the quick note window: leave whatever is on screen first. */
  openNoteRef.current = async (id: string) => {
    if (openRef.current?.note.id === id) return
    if (openRef.current && !(await leaveEditor())) return
    setTrashOpen(false)
    setSelected(null)
    setTimeout(() => {
      const note = notesRef.current.find((n) => n.id === id)
      if (note) enterNote(note)
    }, 250)
  }

  // ----- choosing several notes -----
  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev ?? [])
      if (!next.delete(id)) next.add(id)
      return next
    })

  /** Adds cards to the selection. A folder stands for the notes in it. */
  const selectMany = (ids: string[]) => {
    const found = ids.flatMap((id) => (library.folders.some((f) => f.id === id) ? readableNotes.filter((n) => n.folderId === id).map((n) => n.id) : [id]))
    if (found.length) setSelected((prev) => new Set([...(prev ?? []), ...found]))
  }

  // ----- tags for several notes -----
  const tagQueue = useRef<Promise<unknown>>(Promise.resolve())
  const setTag = (ids: string[], tag: string, on: boolean) => {
    // One after another, so quick clicks never overwrite each other.
    tagQueue.current = tagQueue.current.then(() =>
      attempt(
        (async () => {
          let full = 0
          for (const id of ids) {
            const note = notesRef.current.find((n) => n.id === id)
            if (!note || note.tags.includes(tag) === on) continue
            if (on && note.tags.length >= MAX_TAGS) full++
            else await updateMeta(id, { tags: on ? [...note.tags, tag] : note.tags.filter((x) => x !== tag) })
          }
          if (full) showToast({ text: t.tooManyTags(MAX_TAGS) })
        })()
      )
    )
  }

  const exportNotes = async (ids: string[], format: ExportFormat) => {
    const chosen = ids.flatMap((id) => notesRef.current.find((n) => n.id === id) ?? [])
    const ready: string[] = []
    for (const note of chosen) {
      if (isLocked(note)) {
        const ok = await new Promise<boolean>((done) => setUnlockRequest({ note, done }))
        setUnlockRequest(null)
        if (!ok) continue
      }
      ready.push(note.id)
    }
    try {
      const result = ready.length ? await api.exportNotes(ready, format) : null
      if (!result) return
      const skipped = chosen.length - ready.length
      showToast({ text: t.exported(result.count) + (skipped ? ` · ${t.skippedLocked(skipped)}` : '') })
      setSelected(null)
    } catch (e) {
      console.error(e)
      showToast({ text: t.actionFailed })
    }
  }

  const trashMany = async (ids: string[]) => {
    setSelected(null)
    await attempt(Promise.all(ids.map((id) => updateMeta(id, { deletedAt: Date.now() }))))
    showToast({
      text: t.trashedCount(ids.length),
      action: { label: t.undoAction, onClick: () => void attempt(Promise.all(ids.map((id) => updateMeta(id, { deletedAt: null })))) }
    })
  }

  const moveMany = async (ids: string[], to: string | null) => {
    setSelected(null)
    if (to === 'new') await createFolder(t.newFolder, ids)
    else for (const id of ids) await moveToFolder(id, to)
  }

  const installUpdate = async () => {
    setSettingsOpen(false)
    if (recoveryShown.current || !(await leaveEditor())) return
    await api.installUpdate()
  }

  // ----- backup -----
  const backup = () => attempt(api.backup().then((r) => r && showToast({ text: t.backupDone(r.count) })))
  const reload = async () => {
    const [n, l] = await Promise.all([api.listNotes(), api.getLibrary()])
    libraryRef.current = l
    changeNotes(() => n)
    setLibrary(l)
  }
  const importBackup = async () => {
    try {
      const r = await api.importBackup()
      if (!r) return
      await reload()
      showToast({ text: t.importDone(r.added, r.skipped) })
    } catch (e) {
      console.error(e)
      showToast({ text: t.importFailed })
    }
  }

  // ----- files dropped on the window -----
  /** Work that closing the window waits for. */
  const adding = useRef<Promise<unknown>>(Promise.resolve())
  const addFiles = async (data: DataTransfer, ontoFolder: string | null) => {
    try {
      const dropped = await readDrop(data)
      let skipped = dropped.skipped
      let restored = 0
      let failed = 0
      const saved: Note[] = []
      for (const file of dropped.backups) {
        try {
          restored += (await api.importBackupData(new Uint8Array(await file.arrayBuffer()))).added
        } catch (e) {
          console.error(e)
          skipped++
        }
      }
      if (dropped.backups.length) await reload()

      const into = ontoFolder ?? folder?.id ?? null
      // A dropped folder becomes a folder in OnePad, unless the notes go into an existing one.
      const made = new Map<string, string>()
      if (!into) for (const { folder } of dropped.notes) if (folder && !made.has(folder)) made.set(folder, newId())
      if (made.size) {
        const now = Date.now()
        await changeLibrary((l) => ({ ...l, folders: [...l.folders, ...[...made].map(([name, id]) => ({ id, name: name.slice(0, 60), createdAt: now, lock: null }))] }))
      }
      const added = dropped.notes.map(({ title, content, createdAt, folder }) => ({
        ...blankNote(into ?? (folder ? made.get(folder)! : null)),
        title,
        content,
        createdAt
      }))
      // Several at a time, and shown together at the end: hundreds of files go quickly.
      const ids: string[] = []
      for (let i = 0; i < added.length; i += 16) {
        const results = await Promise.allSettled(added.slice(i, i + 16).map((n) => api.saveNote(n)))
        const done = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
        failed += results.length - done.length
        ids.push(...done.map((n) => n.id))
        saved.push(...done)
      }
      changeNotes((prev) => [...saved, ...prev])

      const parts = [
        ids.length + restored > 0 || !skipped ? t.filesAdded(ids.length + restored) : '',
        skipped ? t.filesSkipped(skipped) : '',
        failed ? t.filesFailed(failed) : '',
        dropped.limited ? t.filesLimited : ''
      ].filter(Boolean)
      showToast({
        text: parts.join(' · '),
        action: ids.length
          ? {
              label: t.undoAction,
              onClick: () =>
                void attempt(Promise.all(ids.map((id) => updateMeta(id, { deletedAt: Date.now() })))).then(async () => {
                  for (const id of made.values()) await removeFolder(id)
                })
            }
          : undefined
      })
    } catch (e) {
      console.error(e)
      showToast({ text: t.actionFailed })
    }
  }

  const openNote = (id: string) => {
    if (openRef.current || trashOpen) return
    const note = notesRef.current.find((n) => n.id === id)
    if (note) enterNote(note)
  }
  /** Shows a note, asking for the code first if it is locked. */
  const enterNote = (note: Note) => {
    if (note.lock?.byFolder && note.folderId) openFolder(note.folderId)
    else if (isLocked(note)) setUnlocking(note)
    else showNote(note)
  }
  const showNote = (note: Note) =>
    setOpen({ note, isNew: false, origin: rectOf(document.querySelector(`[data-note-id="${note.id}"]`), 22) })

  /** Notes that got their lock in the editor and have not been closed since. */
  const lockedHere = useRef(new Set<string>())

  /** Forgets the keys of these notes and takes their text out of the overview. */
  const relock = async (ids: string[]) => {
    const hide = () => changeNotes((prev) => prev.map((n) => (ids.includes(n.id) ? redact(n) : n)))
    hide()
    await attempt(Promise.all(ids.map((id) => api.relockNote(id))))
    hide() // a change that was still being saved may have brought the text back
  }

  /** Closes the editor without asking (the editor already agreed). */
  const finishClose = (target: 'card' | 'fade' = 'card') => {
    const cur = openRef.current
    if (!cur) return
    const id = cur.note.id
    const stillExists = notesRef.current.some((n) => n.id === id && n.deletedAt === null)
    let to: Origin | null = null
    if (target === 'card') {
      to = stillExists ? rectOf(document.querySelector(`[data-note-id="${id}"]`), 22) : fabOrigin()
    }
    setExitTarget(to)
    setClosingIds((ids) => [...ids, id])
    setOpen(null)
    // A lock that was just put on starts working when the note is closed. A note that was
    // unlocked with its code stays open until OnePad is closed.
    if (lockedHere.current.delete(id)) void relock([id])
  }

  const leaveEditor = async (): Promise<boolean> => {
    const cur = openRef.current
    if (!cur) return true
    if (busy.current) return false
    busy.current = true
    try {
      const editor = editors.current.get(cur.note.id)
      const ok = editor ? await editor.prepareLeave() : true
      if (ok) finishClose()
      return ok
    } finally {
      busy.current = false
    }
  }

  /** Locks every unlocked note and folder again without asking (nobody is at the keyboard). */
  const lockNow = async (message?: string) => {
    setUnlocking(null)
    setUnlockingFolder(null)
    setFolderLockSheet(null)
    unlockRequest?.done(false)
    const cur = openRef.current
    let keep = ''
    const curFolder = cur && findFolder((notesRef.current.find((n) => n.id === cur.note.id) ?? cur.note).folderId)
    if (cur && (curFolder?.lock || notesRef.current.some((n) => n.id === cur.note.id && n.lock))) {
      const saved = (await editors.current.get(cur.note.id)?.saveForLock()) ?? true
      if (!saved) keep = cur.note.id // could not save: keep it open rather than lose text
      else if (openRef.current?.note.id === cur.note.id) finishClose()
    }
    const folderIds = libraryRef.current.folders.filter((f) => f.lock?.open && !(keep && f.id === curFolder?.id)).map((f) => f.id)
    const ids = notesRef.current.filter((n) => n.lock?.open && n.id !== keep).map((n) => n.id)
    if (!ids.length && !folderIds.length) return
    await relock(ids)
    await relockFolders(folderIds)
    if (message) showToast({ text: message })
  }
  const lockNowRef = useRef(lockNow)
  lockNowRef.current = lockNow
  const anyUnlocked = notes.some((n) => n.lock?.open) || library.folders.some((f) => f.lock?.open)
  const relockMinutes = settings?.relockAfter ?? 0
  const autoLockedText = t.autoLocked
  useEffect(() => {
    if (!anyUnlocked || relockMinutes === 0) return
    let last = Date.now()
    const active = () => {
      last = Date.now()
    }
    const events = ['keydown', 'pointerdown', 'pointermove', 'wheel'] as const
    for (const e of events) window.addEventListener(e, active, { passive: true, capture: true })
    const timer = setInterval(() => {
      if (Date.now() - last > relockMinutes * 60_000) void lockNowRef.current(autoLockedText)
    }, 5000)
    return () => {
      for (const e of events) window.removeEventListener(e, active, { capture: true })
      clearInterval(timer)
    }
  }, [anyUnlocked, relockMinutes, autoLockedText])
  useEffect(() => api.onRelockRequested(() => void lockNowRef.current()), [])

  const newNote = async () => {
    if (openRef.current && !(await leaveEditor())) return
    setUnlocking(null)
    setLocking(null)
    setUnlockingFolder(null)
    setFolderLockSheet(null)
    setTrashOpen(false)
    setSelected(null)
    const note = blankNote(folder?.id ?? null)
    setOpen({ note, isNew: true, origin: fabOrigin() })
  }

  // ----- commands from keyboard and the macOS menu -----
  const runCommand = async (cmd: MenuCommand) => {
    const editor = openRef.current ? editors.current.get(openRef.current.note.id) : undefined
    switch (cmd) {
      case 'new':
        void newNote()
        break
      case 'save':
        void editor?.save()
        break
      case 'undo':
        if (editor) editor.undo()
        else document.execCommand('undo')
        break
      case 'redo':
        if (editor) editor.redo()
        else document.execCommand('redo')
        break
      case 'find':
        if (openRef.current && !(await leaveEditor())) return
        setTrashOpen(false)
        setTimeout(() => {
          searchRef.current?.focus()
          searchRef.current?.select()
        }, 60)
        break
      case 'settings':
        setSettingsOpen(true)
        break
    }
  }
  // Esc on the overview leaves the folder (dialogs and the editor sit on top and go first).
  useEscape(leaveFolder, folder !== null && !open && !trashOpen)
  useEscape(() => setSelected(null), selected !== null && !open && !trashOpen)

  /** The Delete key moves the chosen notes to the trash. False if it means something else right now. */
  const deleteSelected = (): boolean => {
    if (!selected?.size || open || trashOpen || settingsOpen || tagging || unlocking || unlockRequest || locking || unlockingFolder || folderLockSheet || recoveryKey) return false
    const field = document.activeElement
    if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value) return false
    void trashMany([...selected])
    return true
  }
  const deleteRef = useRef(deleteSelected)
  deleteRef.current = deleteSelected

  const commandRef = useRef(runCommand)
  commandRef.current = runCommand
  const leaveRef = useRef(leaveEditor)
  leaveRef.current = leaveEditor

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!e.defaultPrevented && handleEscape()) e.preventDefault()
        return
      }
      // On a Mac the key with "delete" on it is Backspace.
      if ((e.key === 'Delete' || (isMac && e.key === 'Backspace')) && !e.repeat && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (deleteRef.current()) e.preventDefault()
        return
      }
      if (!modKey(e) || e.altKey || e.repeat) return
      const k = keyOf(e)
      const cmd: MenuCommand | null =
        k === 'n' && !e.shiftKey ? 'new' : k === 's' && !e.shiftKey ? 'save' : k === 'f' && !e.shiftKey ? 'find' : k === ',' ? 'settings' : null
      if (cmd) {
        e.preventDefault()
        void commandRef.current(cmd)
      }
    }
    window.addEventListener('keydown', onKey)
    const offMenu = api.onMenuCommand((cmd) => void commandRef.current(cmd))
    const offClose = api.onCloseRequested(async () => {
      api.closeAck()
      // A folder name that is still being typed counts too.
      const field = document.activeElement
      if (field instanceof HTMLElement && field.matches('.folder-name')) field.blur()
      await Promise.all([tagQueue.current, adding.current])
      // The recovery key is shown only once: do not close over it.
      if (!recoveryShown.current && (await leaveRef.current())) api.closeOk()
      else api.closeCancel()
    })
    return () => {
      window.removeEventListener('keydown', onKey)
      offMenu()
      offClose()
    }
  }, [])

  // ----- derived -----
  // Filtering waits for a quiet moment while typing, so the search box never lags.
  const deferredQuery = useDeferredValue(query)
  const liveNotes = useMemo(() => notes.filter((n) => n.deletedAt === null), [notes])
  const trashedNotes = useMemo(() => notes.filter((n) => n.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!), [notes])
  /** Without the notes in locked folders: search, filters, tags and choosing must not know about those. */
  const readableNotes = useMemo(() => {
    const shut = new Set(library.folders.filter(isShut).map((f) => f.id))
    return shut.size ? liveNotes.filter((n) => !n.folderId || !shut.has(n.folderId)) : liveNotes
  }, [liveNotes, library.folders])
  /** Without locked folders that were deleted. */
  const folders = useMemo(() => library.folders.filter((f) => !f.removed || liveNotes.some((n) => n.folderId === f.id)), [library.folders, liveNotes])
  const allTags = useMemo(() => [...new Set(readableNotes.flatMap((n) => n.tags))].sort((a, b) => a.localeCompare(b, 'th')), [readableNotes])
  const folderId = folder?.id ?? null
  // Inside a folder, search and filters only look at that folder.
  const notesHere = useMemo(() => (folderId ? readableNotes.filter((n) => n.folderId === folderId) : readableNotes), [readableNotes, folderId])
  const tagCounts = useMemo(
    () => allTags.map((name) => ({ name, count: notesHere.filter((n) => n.tags.includes(name)).length })).filter((x) => x.count > 0),
    [allTags, notesHere]
  )
  const usedColors = useMemo(() => COLOR_IDS.filter((c) => notesHere.some((n) => n.color === c)), [notesHere])
  // A tag or colour that no note uses any more silently drops out of the filter.
  const activeFilter = useMemo<Filter>(
    () => ({ tags: filter.tags.filter((x) => tagCounts.some((c) => c.name === x)), colors: filter.colors.filter((c) => usedColors.includes(c)) }),
    [filter, tagCounts, usedColors]
  )
  const sortMode = settings?.sort ?? 'updated'
  // While choosing, notes inside folders are listed directly, just like in search results.
  const searching = deferredQuery.trim() !== '' || activeFilter.tags.length + activeFilter.colors.length > 0 || selected !== null
  const items = useMemo(() => {
    const { tags, colors } = activeFilter
    // A locked folder still shows how many notes it has.
    const matching = (searching || folderId ? notesHere : liveNotes).filter(
      (n) =>
        tags.every((x) => n.tags.includes(x)) &&
        (colors.length === 0 || (n.color !== null && colors.includes(n.color))) &&
        noteMatches(n, deferredQuery)
    )
    return buildItems(matching, { ...library, folders }, folderId, sortMode, t, searching)
  }, [notesHere, liveNotes, activeFilter, deferredQuery, sortMode, t, library, folders, folderId, searching])
  const unlockFolder = unlockingFolder && library.folders.find((f) => f.id === unlockingFolder.id)
  const lockSheetFolder = library.folders.find((f) => f.id === folderLockSheet)
  const hiddenIds = useMemo(() => (open ? [...closingIds, open.note.id] : closingIds), [open, closingIds])

  if (!settings) return <div className="boot" />
  const lang = settings.language

  return (
    <I18nContext.Provider value={{ t, lang }}>
      <MotionConfig reducedMotion="user">
        <div className="app">
          <div className="ambient" aria-hidden="true" />

          <motion.div
            className="home-layer"
            animate={open || trashOpen ? { scale: 0.985, opacity: 0.25 } : { scale: 1, opacity: 1 }}
            transition={spring}
            inert={open || trashOpen ? true : undefined}
          >
            <Home
              items={items}
              folders={folders}
              folder={folder}
              nameFolder={place.naming}
              onLeaveFolder={leaveFolder}
              onRenameFolder={(id, name) =>
                void changeLibrary((l) => ({ ...l, folders: l.folders.map((f) => (f.id === id ? { ...f, name } : f)) }))
              }
              onLockFolder={setFolderLockSheet}
              canDrag={!searching}
              actions={{
                open: openNote,
                openFolder,
                ungroup: (id) => void ungroup(id),
                lockFolder: setFolderLockSheet,
                relockFolder: (id) => void relockFolders([id]).then(() => showToast({ text: t.folderLocked })),
                trashFolder: (id) => void trashFolder(id),
                trash: (ids) => void (ids.length === 1 && !selected ? trash(ids[0]) : trashMany(ids)),
                relock: (id) => void relock([id]).then(() => showToast({ text: t.noteLocked })),
                tag: setTagging,
                exportNotes: (ids, format) => void exportNotes(ids, format),
                selectMany,
                togglePin: (n) => void attempt(updateMeta(n.id, { pinned: !n.pinned })),
                select: toggleSelected,
                lock: (id) => setLocking(notes.find((n) => n.id === id) ?? null),
                reorder,
                combine: (a, b) => void combine(a, b),
                moveToFolder: (ids, to) => void moveMany(ids, to)
              }}
              banner={<UpdateBanner status={update} onInstall={() => void installUpdate()} />}
              selected={selected}
              onSelectMode={() => setSelected(selected ? null : new Set())}
              selectionBar={
                selected && (
                  <SelectionBar
                    key="selection"
                    count={selected.size}
                    total={items.length}
                    folders={folders}
                    onAll={() => setSelected(new Set(items.every((i) => selected.has(i.id)) ? [] : items.map((i) => i.id)))}
                    onTag={() => setTagging([...selected])}
                    onExport={(format) => void exportNotes([...selected], format)}
                    onMove={(to) => void moveMany([...selected], to)}
                    onTrash={() => void trashMany([...selected])}
                    onDone={() => setSelected(null)}
                  />
                )
              }
              totalCount={liveNotes.length}
              trashCount={trashedNotes.length}
              query={query}
              onQuery={setQuery}
              tags={tagCounts}
              colors={usedColors}
              filter={activeFilter}
              onFilter={setFilter}
              hiddenIds={hiddenIds}
              settings={settings}
              searchRef={searchRef}
              fabRef={fabRef}
              onNew={() => void newNote()}
              onOpenTrash={() => setTrashOpen(true)}
              onOpenSettings={() => setSettingsOpen(true)}
              onSettings={updateSettings}
            />
          </motion.div>

          <AnimatePresence>
            {trashOpen && (
              <TrashView
                notes={trashedNotes}
                onRestore={(id) => void restore(id)}
                onDeleteForever={(ids) => void attempt(Promise.all(ids.map(remove)))}
                onClose={() => setTrashOpen(false)}
              />
            )}
          </AnimatePresence>

          <AnimatePresence custom={exitTarget} onExitComplete={() => setClosingIds([])}>
            {open && (
              <motion.div
                key={open.note.id}
                className="editor-shell"
                custom={open.origin}
                variants={sheetVariants}
                initial="from"
                animate="open"
                exit="to"
              >
                <Editor
                  ref={(h) => {
                    if (h) editors.current.set(open.note.id, h)
                    else editors.current.delete(open.note.id)
                  }}
                  note={open.note}
                  isNew={open.isNew}
                  settings={settings}
                  allTags={allTags}
                  onPersist={persist}
                  onMeta={updateMeta}
                  onToast={(text) => showToast({ text })}
                  onLockChanged={(n) => {
                    const before = notesRef.current.find((x) => x.id === n.id)
                    if (n.lock && !before?.lock) lockedHere.current.add(n.id)
                    putNote(n)
                  }}
                  onLockNow={() => void leaveEditor().then((left) => (left ? relock([open.note.id]) : undefined))}
                  onRecoveryKey={setRecoveryKey}
                  onRemove={remove}
                  onBack={() => void leaveEditor()}
                  onTrash={(id) => {
                    finishClose('fade')
                    void trash(id)
                  }}
                  onDiscard={() => finishClose('fade')}
                />
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {unlocking && (
              <UnlockSheet
                key={unlocking.id}
                target={noteTarget(unlocking, t)}
                onClose={() => setUnlocking(null)}
                onUnlocked={(note) => {
                  setUnlocking(null)
                  putNote(note)
                  showNote(note)
                }}
              />
            )}
            {unlockRequest && (
              <UnlockSheet
                key={`export-${unlockRequest.note.id}`}
                target={noteTarget(unlockRequest.note, t)}
                closeOnUnlock
                onClose={() => unlockRequest.done(false)}
                onUnlocked={(note) => {
                  putNote(note)
                  unlockRequest.done(true)
                }}
              />
            )}
            {locking && (
              <SetLockSheet
                key={locking.id}
                onClose={() => setLocking(null)}
                onSubmit={async (options) => {
                  const { note, recoveryKey } = await api.lockNote(locking.id, options)
                  if (recoveryKey) setRecoveryKey(recoveryKey)
                  setLocking(null)
                  putNote(redact(note))
                  void api.relockNote(note.id)
                  showToast({ text: t.noteLocked })
                }}
              />
            )}
            {unlockFolder?.lock && (
              <UnlockSheet
                key={`folder-${unlockFolder.id}`}
                target={folderTarget(unlockFolder, t)}
                onClose={() => setUnlockingFolder(null)}
                onUnlocked={(inside) => {
                  const { id, naming } = unlockingFolder!
                  void attempt(
                    refreshFolderLocks().then(() => {
                      putNotes(inside)
                      setUnlockingFolder(null)
                      setPlace({ folderId: id, naming })
                    })
                  )
                }}
              />
            )}
            {lockSheetFolder && !lockSheetFolder.lock && (
              <SetLockSheet key={`lock-${lockSheetFolder.id}`} folder onClose={() => setFolderLockSheet(null)} onSubmit={(options) => lockFolder(lockSheetFolder.id, options)} />
            )}
            {lockSheetFolder?.lock && (
              <ManageLockSheet
                key={`manage-${lockSheetFolder.id}`}
                folder
                lock={lockSheetFolder.lock}
                onUpdate={async (patch) => {
                  const { recoveryKey } = await api.updateFolderLock(lockSheetFolder.id, patch)
                  if (recoveryKey) setRecoveryKey(recoveryKey)
                  await refreshFolderLocks()
                }}
                onChangeCode={async (kind, code, hint) => {
                  await api.changeFolderCode(lockSheetFolder.id, kind, code, hint)
                  await refreshFolderLocks()
                }}
                onRemove={() => removeFolderLock(lockSheetFolder.id)}
                onLockNow={() => {
                  setFolderLockSheet(null)
                  void relockFolders([lockSheetFolder.id]).then(() => showToast({ text: t.folderLocked }))
                }}
                onClose={() => setFolderLockSheet(null)}
              />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {tagging && (
              <TagSheet
                key="tags"
                notes={readableNotes.filter((n) => tagging.includes(n.id))}
                allTags={allTags}
                onSet={(tag, on) => setTag(tagging, tag, on)}
                onClose={() => setTagging(null)}
              />
            )}
          </AnimatePresence>

          <SettingsSheet
            update={update}
            onInstallUpdate={() => void installUpdate()}
            onBackup={() => void backup()}
            onImport={() => void importBackup()}
            onNewRecoveryKey={() => void attempt(api.newRecoveryKey().then(setRecoveryKey))}
            open={settingsOpen}
            settings={settings}
            info={info}
            onChange={updateSettings}
            onClose={() => setSettingsOpen(false)}
          />

          <DropZone onFiles={(data, folderId) => (adding.current = addFiles(data, folderId))} />
          <RecoveryKeyDialog text={recoveryKey} onDone={() => setRecoveryKey(null)} />
          <Toast toast={toast} onHide={hideToast} />
        </div>
      </MotionConfig>
    </I18nContext.Provider>
  )
}
