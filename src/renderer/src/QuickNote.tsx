// The small "quick note" window. It always saves by itself, whatever the auto-save setting is.
import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { Note, Settings } from '../../shared/types'
import { CheckIcon, GridIcon, XIcon } from './components/Icons'
import { fontCss } from './lib/fonts'
import { I18nContext, STRINGS } from './lib/i18n'
import { bouncy, spring } from './lib/motion'
import { isMac, isWin } from './lib/platform'
import { blankNote } from './lib/text'

const api = window.onepad

export default function QuickNote() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<'new' | 'saving' | 'saved' | 'error'>('new')
  const note = useRef<Note>(blankNote(null))
  const onDisk = useRef<string | null>(null)
  const latest = useRef('')
  latest.current = text
  const chain = useRef<Promise<boolean>>(Promise.resolve(true))
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    void api.getSettings().then(setSettings)
    void api.getInfo().then((info) => document.documentElement.classList.toggle('glass', info.glass))
    document.documentElement.classList.add('quick')
    document.documentElement.classList.toggle('platform-mac', isMac)
    document.documentElement.classList.toggle('platform-win', isWin)
    return api.onSettingsChanged(setSettings)
  }, [])
  useEffect(() => {
    if (!settings) return
    document.documentElement.lang = settings.language
    document.documentElement.style.setProperty('--ui-font', fontCss(settings.fontFamily))
    box.current?.focus()
  }, [settings])

  /** Writes the newest text, or removes the note again if everything was deleted. */
  const flush = (): Promise<boolean> => {
    chain.current = chain.current.then(async () => {
      const content = latest.current
      const empty = !content.trim()
      if (content === onDisk.current || (empty && onDisk.current === null)) return true
      try {
        if (empty) {
          await api.deleteNote(note.current.id)
          onDisk.current = null
          setStatus('new')
        } else {
          setStatus('saving')
          note.current = { ...note.current, content, updatedAt: Date.now() }
          await api.saveNote(note.current)
          onDisk.current = content
          setStatus('saved')
        }
        return true
      } catch (e) {
        console.error(e)
        setStatus('error')
        return false
      }
    })
    return chain.current
  }
  const flushRef = useRef(flush)
  flushRef.current = flush

  useEffect(() => {
    const id = setTimeout(() => void flushRef.current(), 350)
    return () => clearTimeout(id)
  }, [text])

  useEffect(() => {
    // If saving fails the window stays, so the text can still be copied.
    const close = async () => {
      if (await flushRef.current()) api.closeQuick()
      else api.closeCancel()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault()
        void close()
      }
    }
    window.addEventListener('keydown', onKey)
    const off = api.onQuickCloseRequested(() => void close())
    return () => {
      window.removeEventListener('keydown', onKey)
      off()
    }
  }, [])

  if (!settings) return null
  const t = STRINGS[settings.language]
  return (
    <I18nContext.Provider value={{ t, lang: settings.language }}>
      <motion.div className="quick-note" initial={{ opacity: 0, scale: 0.94, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={spring}>
        <header className="quick-bar">
          <span className="quick-title">{t.quickNote}</span>
          {status !== 'new' && (
            <motion.span key={status} className={`quick-status ${status}`} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={bouncy}>
              {status === 'saved' && <CheckIcon size={11} />}
              {status === 'error' ? t.saveFailed : status === 'saved' ? t.saved : t.saving}
            </motion.span>
          )}
          <div className="titlebar-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label={t.openInMain}
              title={t.openInMain}
              disabled={!text.trim()}
              onClick={async () => {
                if ((await flush()) && onDisk.current !== null) api.openInMain(note.current.id)
              }}
            >
              <GridIcon size={15} />
            </button>
            <button type="button" className="icon-btn" aria-label={t.close} title={t.close} onClick={async () => (await flush()) && api.closeQuick()}>
              <XIcon size={14} />
            </button>
          </div>
        </header>
        <textarea
          ref={box}
          value={text}
          autoFocus
          placeholder={t.quickPlaceholder}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          style={{ fontSize: settings.fontSize, fontFamily: fontCss(settings.fontFamily) }}
        />
        <footer className="quick-footer">{t.quickHint}</footer>
      </motion.div>
    </I18nContext.Provider>
  )
}
