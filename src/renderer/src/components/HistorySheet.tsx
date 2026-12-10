// Older versions of one note: pick one on the left, read it on the right, restore it.
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import type { NoteVersion } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { formatDateTime } from '../lib/text'
import { IconButton } from './Controls'
import { XIcon } from './Icons'

export function HistorySheet({
  noteId,
  fontFamily,
  onRestore,
  onClose
}: {
  noteId: string
  fontFamily: string
  onRestore: (v: NoteVersion) => void
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const [versions, setVersions] = useState<NoteVersion[] | null>(null)
  const [selected, setSelected] = useState(0)
  useEscape(onClose)

  useEffect(() => {
    let alive = true
    window.onepad
      .listVersions(noteId)
      .catch(() => [])
      .then((v) => alive && setVersions(v))
    return () => {
      alive = false
    }
  }, [noteId])

  const current = versions?.[selected]
  return (
    <motion.div
      className="scrim"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        className="history-sheet glass-panel"
        role="dialog"
        aria-modal="true"
        aria-label={t.history}
        initial={{ opacity: 0, y: 40, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 30, scale: 0.96, transition: { duration: 0.18 } }}
        transition={bouncy}
      >
        <div className="sheet-header">
          <div>
            <h2>{t.history}</h2>
            <span className="row-hint">{t.historyHint}</span>
          </div>
          <IconButton label={t.done} onClick={onClose}>
            <XIcon size={16} />
          </IconButton>
        </div>
        {versions && versions.length === 0 && <p className="history-empty">{t.historyEmpty}</p>}
        {current && (
          <div className="history-body">
            <div className="history-list">
              {versions.map((v, i) => (
                <button key={v.id} type="button" className={`history-row ${i === selected ? 'selected' : ''}`} onClick={() => setSelected(i)}>
                  <span>{formatDateTime(v.savedAt, lang, t)}</span>
                  <small>{v.title || v.content.trim().slice(0, 40) || t.untitled}</small>
                </button>
              ))}
            </div>
            <div className="history-preview" style={{ fontFamily }}>
              {current.title && <h3>{current.title}</h3>}
              <pre>{current.content}</pre>
            </div>
          </div>
        )}
        {current && (
          <div className="sheet-footer">
            <motion.button type="button" className="btn primary" whileTap={{ scale: 0.96 }} onClick={() => onRestore(current)}>
              {t.restoreVersion}
            </motion.button>
          </div>
        )}
      </motion.div>
    </motion.div>
  )
}
