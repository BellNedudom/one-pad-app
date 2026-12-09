// Top-level app: loads data, switches between the overview and the editor,
// handles keyboard shortcuts and the "close window" flow.
import { AnimatePresence, MotionConfig, motion, type Variants } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppInfo, MenuCommand, Note, Settings } from '../../shared/types'
import { Dialog } from './components/Dialog'
import { Editor, type EditorHandle } from './components/Editor'
import { Home } from './components/Home'
import { TrashIcon } from './components/Icons'
import { SettingsSheet } from './components/SettingsSheet'
import { handleEscape } from './lib/escape'
import { fontCss, loadLineSeed } from './lib/fonts'
import { I18nContext, STRINGS } from './lib/i18n'
import { softSpring, spring } from './lib/motion'
import { isMac, isWin, modKey } from './lib/platform'
import { newId, noteMatches } from './lib/text'

const api = window.onepad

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
  const [open, setOpen] = useState<OpenState | null>(null)
  const [exitTarget, setExitTarget] = useState<Origin | null>(null)
  const [closingIds, setClosingIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [lineSeedReady, setLineSeedReady] = useState(false)

  const editors = useRef(new Map<string, EditorHandle>())
  const openRef = useRef(open)
  openRef.current = open
  const notesRef = useRef(notes)
  notesRef.current = notes
  const busy = useRef(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const fabRef = useRef<HTMLButtonElement>(null)

  // ----- load -----
  useEffect(() => {
    Promise.all([api.getSettings(), api.listNotes(), api.getInfo()]).then(([s, n, i]) => {
      setSettings(s)
      setNotes(n)
      setInfo(i)
    })
    loadLineSeed().then(setLineSeedReady)
    return api.onSettingsChanged(setSettings)
  }, [])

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
  const persist = useCallback(async (note: Note) => {
    await api.saveNote(note)
    setNotes((prev) => {
      const i = prev.findIndex((n) => n.id === note.id)
      if (i < 0) return [note, ...prev]
      const copy = prev.slice()
      copy[i] = note
      return copy
    })
  }, [])

  const remove = useCallback(async (id: string) => {
    await api.deleteNote(id)
    setNotes((prev) => prev.filter((n) => n.id !== id))
  }, [])

  // ----- open / close the editor -----
  const fabOrigin = () => rectOf(fabRef.current, 28)

  const openNote = (id: string) => {
    if (openRef.current) return
    const note = notesRef.current.find((n) => n.id === id)
    if (!note) return
    setOpen({ note, isNew: false, origin: rectOf(document.querySelector(`[data-note-id="${id}"]`), 22) })
  }

  /** Closes the editor without asking (the editor already agreed). */
  const finishClose = (target: 'card' | 'fade' = 'card') => {
    const cur = openRef.current
    if (!cur) return
    const id = cur.note.id
    const stillExists = notesRef.current.some((n) => n.id === id)
    let to: Origin | null = null
    if (target === 'card') {
      to = stillExists ? rectOf(document.querySelector(`[data-note-id="${id}"]`), 22) : fabOrigin()
    }
    setExitTarget(to)
    setClosingIds((ids) => [...ids, id])
    setOpen(null)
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

  const newNote = async () => {
    if (openRef.current && !(await leaveEditor())) return
    const now = Date.now()
    const note: Note = {
      id: newId(),
      title: '',
      content: '',
      createdAt: now,
      updatedAt: now,
      fontFamily: null,
      fontSize: null,
      autoSave: null
    }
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
      if (await leaveRef.current()) api.closeOk()
    })
    return () => {
      window.removeEventListener('keydown', onKey)
      offMenu()
      offClose()
    }
  }, [])

  // ----- derived -----
  const visibleNotes = useMemo(
    () => notes.filter((n) => noteMatches(n, query)).sort((a, b) => b.updatedAt - a.updatedAt),
    [notes, query]
  )
  const hiddenIds = useMemo(() => (open ? [...closingIds, open.note.id] : closingIds), [open, closingIds])

  if (!settings) return <div className="boot" />
  const lang = settings.language

  return (
    <I18nContext.Provider value={{ t: STRINGS[lang], lang }}>
      <MotionConfig reducedMotion="user">
        <div className="app">
          <div className="ambient" aria-hidden="true">
            <span className="blob b1" />
            <span className="blob b2" />
            <span className="blob b3" />
          </div>

          <motion.div
            className="home-layer"
            animate={open ? { scale: 0.985, opacity: 0.25 } : { scale: 1, opacity: 1 }}
            transition={spring}
            inert={open ? true : undefined}
          >
            <Home
              notes={visibleNotes}
              totalCount={notes.length}
              query={query}
              onQuery={setQuery}
              hiddenIds={hiddenIds}
              settings={settings}
              searchRef={searchRef}
              fabRef={fabRef}
              onOpen={openNote}
              onNew={() => void newNote()}
              onDelete={setPendingDelete}
              onOpenSettings={() => setSettingsOpen(true)}
              onToggleOnTop={() => updateSettings({ alwaysOnTop: !settings.alwaysOnTop })}
            />
          </motion.div>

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
                  lineSeedReady={lineSeedReady}
                  onPersist={persist}
                  onRemove={remove}
                  onBack={() => void leaveEditor()}
                  onDeleted={() => finishClose('fade')}
                />
              </motion.div>
            )}
          </AnimatePresence>

          <SettingsSheet
            open={settingsOpen}
            settings={settings}
            info={info}
            lineSeedReady={lineSeedReady}
            onChange={updateSettings}
            onClose={() => setSettingsOpen(false)}
          />

          <Dialog
            open={pendingDelete !== null}
            title={STRINGS[lang].deleteTitle}
            body={STRINGS[lang].deleteBody}
            icon={<TrashIcon size={26} />}
            onDismiss={() => setPendingDelete(null)}
            actions={[
              { label: STRINGS[lang].cancel, onClick: () => setPendingDelete(null) },
              {
                label: STRINGS[lang].delete,
                kind: 'danger',
                onClick: () => {
                  const id = pendingDelete
                  setPendingDelete(null)
                  if (id) void remove(id)
                }
              }
            ]}
          />
        </div>
      </MotionConfig>
    </I18nContext.Provider>
  )
}
