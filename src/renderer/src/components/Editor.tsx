// The note editor: plain text, per-note font/size/auto-save, word count, undo/redo.
import { AnimatePresence, motion } from 'motion/react'
import {
  forwardRef,
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState
} from 'react'
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from '../../../shared/types'
import type { FontId, Note, NoteMeta, NoteVersion, SaveOptions, Settings } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { FONTS, fontCss, fontLabel } from '../lib/fonts'
import { History, type Snapshot } from '../lib/history'
import { useI18n } from '../lib/i18n'
import { bouncy, snappy, spring } from '../lib/motion'
import { isMac, modKey, shortcut } from '../lib/platform'
import { formatDate, isNoteEmpty, makeCounter } from '../lib/text'
import { IconButton, Segmented, Stepper } from './Controls'
import { Dialog } from './Dialog'
import { HistorySheet } from './HistorySheet'
import { CheckIcon, ChevronLeftIcon, ClockIcon, LockIcon, PinIcon, RedoIcon, TextFormatIcon, TrashIcon, UndoIcon } from './Icons'
import { ColorPicker, TagEditor } from './Labels'
import { ManageLockSheet, SetLockSheet } from './Lock'
import { useOutsideClick } from './Menu'

export interface EditorHandle {
  /** Saves or discards as needed before leaving. Resolves to false if the user cancelled. */
  prepareLeave(): Promise<boolean>
  save(): Promise<boolean>
  /** Saves no matter what the auto-save setting is, without asking. Used when a note locks itself. */
  saveForLock(): Promise<boolean>
  undo(): void
  redo(): void
}

/** Everything about the open note except its text. */
type Prefs = Omit<NoteMeta, 'deletedAt' | 'folderId'>

const prefsOf = (n: Note): Prefs => ({
  fontFamily: n.fontFamily,
  fontSize: n.fontSize,
  autoSave: n.autoSave,
  pinned: n.pinned,
  color: n.color,
  tags: n.tags
})

interface EditorProps {
  note: Note
  isNew: boolean
  settings: Settings
  /** Every tag used in any note, for suggestions. */
  allTags: string[]
  onPersist(note: Note, options?: SaveOptions): Promise<void>
  onMeta(id: string, patch: Partial<NoteMeta>): Promise<void>
  /** Deletes a note for good (used for notes that were never really written). */
  onRemove(id: string): Promise<void>
  onToast(text: string): void
  /** The note was locked, its lock changed, or the lock was removed. */
  onLockChanged(note: Note): void
  /** Close the note and lock it again right away. */
  onLockNow(): void
  onRecoveryKey(text: string): void
  /** Ask the app to close the editor (runs prepareLeave). */
  onBack(): void
  /** Move this (already saved) note to the trash and close the editor. */
  onTrash(id: string): void
  /** The note had nothing worth keeping; just close. */
  onDiscard(): void
}

type UnsavedChoice = 'save' | 'discard' | 'cancel'

/** Letter-based key name that also works while a Thai keyboard layout is active. */
const keyOf = (e: React.KeyboardEvent) =>
  /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()

export const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(props, ref) {
  const { note, isNew, settings } = props
  const { t, lang } = useI18n()

  const [title, setTitle] = useState(note.title)
  const [content, setContent] = useState(note.content)
  const [prefs, setPrefs] = useState<Prefs>(() => prefsOf(note))
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [savedPulse, setSavedPulse] = useState(0)
  const [popover, setPopover] = useState(false)
  const [unsavedOpen, setUnsavedOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [lockOpen, setLockOpen] = useState(false)
  const [, rerender] = useReducer((x: number) => x + 1, 0)

  const savedRef = useRef<Note | null>(isNew ? null : note)
  const latest = useRef({ title, content, prefs })
  latest.current = { title, content, prefs }
  const propsRef = useRef(props)
  propsRef.current = props

  const history = useRef(new History({ value: note.content, selStart: note.content.length, selEnd: note.content.length }))
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const pendingSel = useRef<[number, number] | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const unsavedResolve = useRef<((c: UnsavedChoice) => void) | null>(null)
  const leaving = useRef<Promise<boolean> | null>(null)

  const autoSave = prefs.autoSave ?? settings.autoSave
  const autoSaveRef = useRef(autoSave)
  autoSaveRef.current = autoSave
  const fontId = prefs.fontFamily ?? settings.fontFamily
  const fontSize = prefs.fontSize ?? settings.fontSize

  const saved = savedRef.current
  const empty = isNoteEmpty({ title, content })
  const dirty = saved ? saved.title !== title || saved.content !== content : !empty

  // Focus: new notes start in the title, existing ones at the end of the text.
  useEffect(() => {
    const id = setTimeout(() => {
      if (isNew) titleRef.current?.focus()
      else {
        const b = bodyRef.current
        if (b) {
          b.focus()
          b.setSelectionRange(b.value.length, b.value.length)
          b.scrollTop = b.scrollHeight
        }
      }
    }, 120)
    return () => clearTimeout(id)
  }, [isNew])

  /** Queue work so saves never overlap or arrive out of order. */
  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = chain.current.catch(() => {}).then(job)
    chain.current = run
    return run
  }, [])

  const save = useCallback(
    (options?: SaveOptions): Promise<boolean> =>
      enqueue(async () => {
        const { title, content, prefs } = latest.current
        if (isNoteEmpty({ title, content })) return true // empty notes are never written
        const s = savedRef.current
        if (s && s.title === title && s.content === content) return true
        const next: Note = {
          ...(s ?? note),
          title,
          content,
          ...prefs,
          updatedAt: Date.now()
        }
        setSaving(true)
        try {
          await propsRef.current.onPersist(next, options)
          savedRef.current = next
          setSaveError(false)
          setSavedPulse((x) => x + 1)
          return true
        } catch (err) {
          console.error(err)
          setSaveError(true)
          return false
        } finally {
          setSaving(false)
        }
      }),
    [enqueue, note]
  )

  // Per-note choices (font, colour, tags, pin…) apply right away, without touching the text.
  const updatePrefs = (patch: Partial<Prefs>) => {
    const next = { ...latest.current.prefs, ...patch }
    latest.current.prefs = next
    setPrefs(next)
    void enqueue(async () => {
      const s = savedRef.current
      if (!s) return
      await propsRef.current.onMeta(s.id, patch)
      savedRef.current = { ...s, ...next }
    }).catch(() => setSaveError(true))
  }

  // Auto-save shortly after typing stops.
  useEffect(() => {
    if (!autoSave || !dirty || empty) return
    const id = setTimeout(() => void save(), 600)
    return () => clearTimeout(id)
  }, [title, content, autoSave, dirty, empty, save])

  // ----- undo / redo -----
  const applySnapshot = (s: Snapshot) => {
    setContent(s.value)
    latest.current.content = s.value
    pendingSel.current = [s.selStart, s.selEnd]
    rerender()
  }
  const undo = () => {
    const s = history.current.undo()
    if (s) applySnapshot(s)
  }
  const redo = () => {
    const s = history.current.redo()
    if (s) applySnapshot(s)
  }
  useLayoutEffect(() => {
    const sel = pendingSel.current
    const b = bodyRef.current
    if (sel && b) {
      pendingSel.current = null
      b.focus()
      b.setSelectionRange(sel[0], sel[1])
    }
  })

  const changeBody = (value: string, selStart: number, selEnd: number) => {
    setContent(value)
    history.current.record({ value, selStart, selEnd })
    rerender()
  }

  const onBodyKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (modKey(e) && !e.altKey) {
      const k = keyOf(e)
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
      } else if ((k === 'z' && e.shiftKey) || (k === 'y' && !isMac)) {
        e.preventDefault()
        redo()
      }
      return
    }
    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      const el = e.currentTarget
      const { selectionStart: a, selectionEnd: b, value } = el
      const v = value.slice(0, a) + '\t' + value.slice(b)
      history.current.seal()
      changeBody(v, a + 1, a + 1)
      pendingSel.current = [a + 1, a + 1]
    }
  }

  const onTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.currentTarget.selectionStart === e.currentTarget.value.length)) {
      e.preventDefault()
      const b = bodyRef.current
      b?.focus()
      b?.setSelectionRange(0, 0)
      return
    }
    // macOS has no native Undo menu item in OnePad, so trigger the input's own undo here.
    if (isMac && e.metaKey && keyOf(e) === 'z') {
      e.preventDefault()
      document.execCommand(e.shiftKey ? 'redo' : 'undo')
    }
  }

  // ----- leaving -----
  const askUnsaved = () =>
    new Promise<UnsavedChoice>((resolve) => {
      unsavedResolve.current = resolve
      setUnsavedOpen(true)
    })
  const answerUnsaved = (c: UnsavedChoice) => {
    setUnsavedOpen(false)
    unsavedResolve.current?.(c)
    unsavedResolve.current = null
  }

  const prepareLeave = (): Promise<boolean> => {
    if (leaving.current) return leaving.current
    const run = (async () => {
      await chain.current.catch(() => {})
      const { title, content } = latest.current
      if (isNoteEmpty({ title, content })) {
        // Nothing written: drop a new note. A note that existed before and was emptied goes
        // to the trash with its last text instead, in case it was cleared by accident.
        if (savedRef.current) {
          const { title, content } = savedRef.current
          if (isNew && (title + content).trim().length < 20) await propsRef.current.onRemove(note.id)
          else await propsRef.current.onMeta(note.id, { deletedAt: Date.now() })
        }
        return true
      }
      const s = savedRef.current
      const isDirty = !s || s.title !== title || s.content !== content
      if (!isDirty) return true
      if (autoSaveRef.current) return save()
      const choice = await askUnsaved()
      if (choice === 'cancel') return false
      if (choice === 'save') return save()
      return true
    })()
    leaving.current = run
    run.finally(() => {
      leaving.current = null
    })
    return run
  }

  // ----- delete & history -----
  const trash = async () => {
    await save() // keep the newest text, so a restored note is complete
    if (savedRef.current) propsRef.current.onTrash(note.id)
    else propsRef.current.onDiscard()
  }

  const restoreVersion = async (v: NoteVersion) => {
    setHistoryOpen(false)
    await save() // the text being replaced becomes a version of its own
    history.current.seal()
    setTitle(v.title)
    latest.current = { ...latest.current, title: v.title, content: v.content }
    changeBody(v.content, v.content.length, v.content.length)
    if (await save({ snapshot: true })) propsRef.current.onToast(t.versionRestored)
  }

  // ----- locking -----
  const openLock = async () => {
    if (await save()) setLockOpen(savedRef.current !== null)
  }
  const lockChanged = (next: Note) => {
    if (savedRef.current) savedRef.current = { ...savedRef.current, lock: next.lock }
    rerender()
    propsRef.current.onLockChanged(next)
  }

  useImperativeHandle(ref, () => ({
    prepareLeave,
    saveForLock: async () => {
      if (unsavedResolve.current) answerUnsaved('cancel')
      await leaving.current
      return save()
    },
    save: async () => {
      history.current.seal()
      return save()
    },
    undo: () => {
      if (document.activeElement === titleRef.current) document.execCommand('undo')
      else undo()
    },
    redo: () => {
      if (document.activeElement === titleRef.current) document.execCommand('redo')
      else redo()
    }
  }))

  useEscape(() => propsRef.current.onBack())
  useEscape(() => setPopover(false), popover)
  const popoverRef = useOutsideClick(popover, () => setPopover(false))

  const deferred = useDeferredValue(content)
  const [count] = useState(makeCounter)
  const { words, chars } = useMemo(() => count(deferred), [count, deferred])

  const status: 'saving' | 'error' | 'dirty' | 'saved' | 'new' = saving
    ? 'saving'
    : saveError
      ? 'error'
      : dirty
        ? 'dirty'
        : saved
          ? 'saved'
          : 'new'

  const statusLabel = {
    saving: t.saving,
    error: t.saveFailed,
    dirty: autoSave ? t.saving : t.unsaved,
    saved: t.saved,
    new: t.newNote
  }[status]

  return (
    <div className={`editor ${prefs.color ? `tinted c-${prefs.color}` : ''}`}>
      <header className="titlebar editor-bar">
        <motion.button type="button" className="back-btn" onClick={props.onBack} whileTap={{ scale: 0.94 }} transition={snappy}>
          <ChevronLeftIcon size={20} />
          <span>{t.back}</span>
        </motion.button>
        <div className="titlebar-actions">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={status + savedPulse}
              className={`status-pill ${status}`}
              initial={{ opacity: 0, scale: 0.7, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={bouncy}
              title={!autoSave && status === 'dirty' ? shortcut('S') : undefined}
            >
              {status === 'saved' && <CheckIcon size={12} />}
              {statusLabel}
              {!autoSave && status === 'dirty' && <kbd>{shortcut('S')}</kbd>}
            </motion.span>
          </AnimatePresence>
          <IconButton label={`${t.undo} (${shortcut('Z')})`} onClick={undo} disabled={!history.current.canUndo} className="wide-only">
            <UndoIcon />
          </IconButton>
          <IconButton label={`${t.redo} (${isMac ? shortcut('Z', true) : shortcut('Y')})`} onClick={redo} disabled={!history.current.canRedo} className="wide-only">
            <RedoIcon />
          </IconButton>
          <IconButton label={prefs.pinned ? t.unpin : t.pin} active={prefs.pinned} onClick={() => updatePrefs({ pinned: !prefs.pinned })}>
            <PinIcon />
          </IconButton>
          <IconButton label={saved?.lock ? t.lockSettings : t.lockNote} active={!!saved?.lock} onClick={() => void openLock()} disabled={empty}>
            <LockIcon />
          </IconButton>
          <IconButton label={t.history} onClick={() => setHistoryOpen(true)} disabled={!saved}>
            <ClockIcon />
          </IconButton>
          <div className="popover-anchor" ref={popoverRef}>
            <IconButton label={t.textOptions} onClick={() => setPopover((v) => !v)} active={popover}>
              <TextFormatIcon size={20} />
            </IconButton>
            <AnimatePresence>
              {popover && (
                <TextPopover
                  prefs={prefs}
                  settings={settings}
                  onChange={updatePrefs}
                />
              )}
            </AnimatePresence>
          </div>
          <IconButton label={t.deleteNote} onClick={() => void trash()} danger>
            <TrashIcon />
          </IconButton>
        </div>
      </header>

      <motion.div
        className="editor-body"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...spring, delay: 0.05 }}
        style={{ fontFamily: fontCss(fontId) }}
      >
        <input
          ref={titleRef}
          className="title-input"
          value={title}
          placeholder={t.titlePlaceholder}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={onTitleKeyDown}
          spellCheck={false}
          style={{ fontSize: Math.round(fontSize * 1.6) }}
        />
        <div className="meta-line">
          <span>{saved ? t.edited(formatDate(saved.updatedAt, lang, t)) : t.newNote}</span>
          <ColorPicker value={prefs.color} onChange={(color) => updatePrefs({ color })} />
          <TagEditor tags={prefs.tags} allTags={props.allTags} onChange={(tags) => updatePrefs({ tags })} />
        </div>
        <textarea
          ref={bodyRef}
          className="body-input"
          value={content}
          placeholder={t.bodyPlaceholder}
          onChange={(e) => changeBody(e.target.value, e.target.selectionStart, e.target.selectionEnd)}
          onKeyDown={onBodyKeyDown}
          spellCheck={false}
          style={{ fontSize }}
        />
      </motion.div>

      <footer className="editor-footer">
        <span>
          {t.words(words)} · {t.chars(chars)}
        </span>
        <span className="footer-right">
          {!autoSave && <span className="footer-hint">{t.autoSave}: {t.off}</span>}
          {fontLabel(fontId)} · {fontSize}px
        </span>
      </footer>

      <Dialog
        open={unsavedOpen}
        title={t.unsavedTitle}
        body={t.unsavedBody}
        onDismiss={() => answerUnsaved('cancel')}
        actions={[
          { label: t.save, kind: 'primary', onClick: () => answerUnsaved('save') },
          { label: t.dontSave, kind: 'danger', onClick: () => answerUnsaved('discard') },
          { label: t.cancel, onClick: () => answerUnsaved('cancel') }
        ]}
      />
      <AnimatePresence>
        {lockOpen && saved && !saved.lock && (
          <SetLockSheet
            key="set"
            onClose={() => setLockOpen(false)}
            onSubmit={async (options) => {
              const { note: next, recoveryKey } = await window.onepad.lockNote(note.id, options)
              if (recoveryKey) props.onRecoveryKey(recoveryKey)
              lockChanged(next)
              setLockOpen(false)
              props.onToast(t.noteLocked)
            }}
          />
        )}
        {lockOpen && saved?.lock && (
          <ManageLockSheet
            key="manage"
            lock={saved.lock}
            showTitle={saved.lock.showTitle}
            onUpdate={async (patch) => {
              const { note: next, recoveryKey } = await window.onepad.updateLock(note.id, patch)
              lockChanged(next)
              if (recoveryKey) props.onRecoveryKey(recoveryKey)
            }}
            onChangeCode={async (kind, code, hint) => lockChanged(await window.onepad.changeCode(note.id, kind, code, hint))}
            onRemove={async () => lockChanged(await window.onepad.removeLock(note.id))}
            onLockNow={() => {
              setLockOpen(false)
              props.onLockNow()
            }}
            onClose={() => setLockOpen(false)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {historyOpen && (
          <HistorySheet noteId={note.id} fontFamily={fontCss(fontId)} onRestore={(v) => void restoreVersion(v)} onClose={() => setHistoryOpen(false)} />
        )}
      </AnimatePresence>
    </div>
  )
})

function TextPopover({
  prefs,
  settings,
  onChange
}: {
  prefs: Prefs
  settings: Settings
  onChange: (p: Partial<Prefs>) => void
}) {
  const { t } = useI18n()

  const fontOptions: { id: FontId | null; label: string; css: string }[] = [
    { id: null, label: `${t.followApp} (${fontLabel(settings.fontFamily)})`, css: fontCss(settings.fontFamily) },
    ...FONTS.map((f) => ({ id: f.id, label: f.label, css: f.css }))
  ]
  const autoValue = prefs.autoSave === null ? 'app' : prefs.autoSave ? 'on' : 'off'

  return (
    <motion.div
      className="popover glass-panel"
      initial={{ opacity: 0, scale: 0.85, y: -8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9, y: -6, transition: { duration: 0.12 } }}
      transition={bouncy}
    >
      <div className="popover-heading">{t.thisNoteOnly}</div>

      <div className="popover-section-label">{t.font}</div>
      <div className="font-list">
        {fontOptions.map((f) => {
          const selected = prefs.fontFamily === f.id
          return (
            <button key={f.id ?? 'app'} type="button" className={`font-row ${selected ? 'selected' : ''}`} onClick={() => onChange({ fontFamily: f.id })}>
              <span className="font-row-name" style={{ fontFamily: f.css }}>
                {f.label}
              </span>
              <span className="font-row-sample" style={{ fontFamily: f.css }}>
                {t.fontPreview}
              </span>
              <AnimatePresence>
                {selected && (
                  <motion.span className="font-row-check" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={bouncy}>
                    <CheckIcon size={14} />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          )
        })}
      </div>

      <div className="popover-row">
        <span className="popover-section-label inline">{t.fontSize}</span>
        <Stepper
          label={t.fontSize}
          value={prefs.fontSize ?? settings.fontSize}
          min={FONT_SIZE_MIN}
          max={FONT_SIZE_MAX}
          onChange={(v) => onChange({ fontSize: v })}
        />
      </div>
      {prefs.fontSize !== null && (
        <button type="button" className="link-btn" onClick={() => onChange({ fontSize: null })}>
          {t.resetToDefault} ({settings.fontSize}px)
        </button>
      )}

      <div className="popover-section-label">{t.autoSave}</div>
      <Segmented
        label={t.autoSave}
        value={autoValue}
        onChange={(v) => onChange({ autoSave: v === 'app' ? null : v === 'on' })}
        options={[
          { value: 'app', label: `${t.followApp} (${settings.autoSave ? t.on : t.off})` },
          { value: 'on', label: t.on },
          { value: 'off', label: t.off }
        ]}
      />
    </motion.div>
  )
}
