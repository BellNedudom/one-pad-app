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
import type { FontId, Note, Settings } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { FONTS, fontCss, fontLabel } from '../lib/fonts'
import { History, type Snapshot } from '../lib/history'
import { useI18n } from '../lib/i18n'
import { bouncy, snappy, spring } from '../lib/motion'
import { isMac, modKey, shortcut } from '../lib/platform'
import { countChars, countWords, formatDate, isNoteEmpty } from '../lib/text'
import { IconButton, Segmented, Stepper } from './Controls'
import { Dialog } from './Dialog'
import { CheckIcon, ChevronLeftIcon, RedoIcon, TextFormatIcon, TrashIcon, UndoIcon } from './Icons'

export interface EditorHandle {
  /** Saves or discards as needed before leaving. Resolves to false if the user cancelled. */
  prepareLeave(): Promise<boolean>
  save(): Promise<boolean>
  undo(): void
  redo(): void
}

interface Prefs {
  fontFamily: FontId | null
  fontSize: number | null
  autoSave: boolean | null
}

interface EditorProps {
  note: Note
  isNew: boolean
  settings: Settings
  lineSeedReady: boolean
  onPersist(note: Note): Promise<void>
  onRemove(id: string): Promise<void>
  /** Ask the app to close the editor (runs prepareLeave). */
  onBack(): void
  /** The note was deleted from inside the editor; close without asking. */
  onDeleted(): void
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
  const [prefs, setPrefs] = useState<Prefs>({ fontFamily: note.fontFamily, fontSize: note.fontSize, autoSave: note.autoSave })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [savedPulse, setSavedPulse] = useState(0)
  const [popover, setPopover] = useState(false)
  const [dialog, setDialog] = useState<null | 'unsaved' | 'delete'>(null)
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
    (): Promise<boolean> =>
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
          await propsRef.current.onPersist(next)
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

  // Per-note font/size/auto-save choices apply right away, without touching the text.
  const updatePrefs = (patch: Partial<Prefs>) => {
    const next = { ...latest.current.prefs, ...patch }
    latest.current.prefs = next
    setPrefs(next)
    void enqueue(async () => {
      const s = savedRef.current
      if (!s) return
      const updated = { ...s, ...next }
      await propsRef.current.onPersist(updated)
      savedRef.current = updated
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
      setDialog('unsaved')
    })
  const answerUnsaved = (c: UnsavedChoice) => {
    setDialog(null)
    unsavedResolve.current?.(c)
    unsavedResolve.current = null
  }

  const prepareLeave = (): Promise<boolean> => {
    if (leaving.current) return leaving.current
    const run = (async () => {
      await chain.current.catch(() => {})
      const { title, content } = latest.current
      if (isNoteEmpty({ title, content })) {
        // Nothing written: drop the note (also removes an existing note that was emptied).
        if (savedRef.current) await propsRef.current.onRemove(note.id)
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

  useImperativeHandle(ref, () => ({
    prepareLeave,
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

  const deferred = useDeferredValue(content)
  const words = useMemo(() => countWords(deferred), [deferred])
  const chars = useMemo(() => countChars(deferred), [deferred])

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
    <div className="editor">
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
          <IconButton label={`${t.undo} (${shortcut('Z')})`} onClick={undo} disabled={!history.current.canUndo}>
            <UndoIcon />
          </IconButton>
          <IconButton label={`${t.redo} (${isMac ? shortcut('Z', true) : shortcut('Y')})`} onClick={redo} disabled={!history.current.canRedo}>
            <RedoIcon />
          </IconButton>
          <div className="popover-anchor">
            <IconButton label={t.textOptions} onClick={() => setPopover((v) => !v)} active={popover}>
              <TextFormatIcon size={20} />
            </IconButton>
            <AnimatePresence>
              {popover && (
                <TextPopover
                  prefs={prefs}
                  settings={settings}
                  lineSeedReady={props.lineSeedReady}
                  onChange={updatePrefs}
                  onClose={() => setPopover(false)}
                />
              )}
            </AnimatePresence>
          </div>
          <IconButton label={t.deleteNote} onClick={() => setDialog('delete')} danger>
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
        <div className="meta-line">{saved ? t.edited(formatDate(saved.updatedAt, lang, t)) : t.newNote}</div>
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
        open={dialog === 'unsaved'}
        title={t.unsavedTitle}
        body={t.unsavedBody}
        onDismiss={() => answerUnsaved('cancel')}
        actions={[
          { label: t.save, kind: 'primary', onClick: () => answerUnsaved('save') },
          { label: t.dontSave, kind: 'danger', onClick: () => answerUnsaved('discard') },
          { label: t.cancel, onClick: () => answerUnsaved('cancel') }
        ]}
      />
      <Dialog
        open={dialog === 'delete'}
        title={t.deleteTitle}
        body={t.deleteBody}
        icon={<TrashIcon size={26} />}
        onDismiss={() => setDialog(null)}
        actions={[
          { label: t.cancel, onClick: () => setDialog(null) },
          {
            label: t.delete,
            kind: 'danger',
            onClick: async () => {
              setDialog(null)
              await chain.current.catch(() => {})
              if (savedRef.current) await props.onRemove(note.id)
              savedRef.current = null
              latest.current = { ...latest.current, title: '', content: '' }
              props.onDeleted()
            }
          }
        ]}
      />
    </div>
  )
})

function TextPopover({
  prefs,
  settings,
  lineSeedReady,
  onChange,
  onClose
}: {
  prefs: Prefs
  settings: Settings
  lineSeedReady: boolean
  onChange: (p: Partial<Prefs>) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const anchor = panel.current?.parentElement
      if (anchor && !anchor.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [onClose])

  const fontOptions: { id: FontId | null; label: string; css: string }[] = [
    { id: null, label: `${t.followApp} (${fontLabel(settings.fontFamily)})`, css: fontCss(settings.fontFamily) },
    ...FONTS.map((f) => ({ id: f.id, label: f.label, css: f.css }))
  ]
  const autoValue = prefs.autoSave === null ? 'app' : prefs.autoSave ? 'on' : 'off'

  return (
    <motion.div
      ref={panel}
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
          const missing = f.id === 'line-seed-sans-th' && !lineSeedReady
          return (
            <button key={f.id ?? 'app'} type="button" className={`font-row ${selected ? 'selected' : ''}`} onClick={() => onChange({ fontFamily: f.id })}>
              <span className="font-row-name" style={{ fontFamily: f.css }}>
                {f.label}
                {missing && <small>{t.fontMissing}</small>}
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
