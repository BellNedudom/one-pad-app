// Deleted notes: restore them, or delete them for good.
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { TRASH_DAYS } from '../../../shared/types'
import type { Note } from '../../../shared/types'
import { useEscape } from '../lib/escape'
import { useI18n } from '../lib/i18n'
import { snappy, softSpring, spring } from '../lib/motion'
import { cardText, isLocked } from '../lib/text'
import { IconButton } from './Controls'
import { Dialog } from './Dialog'
import { EmptyState } from './Home'
import { ChevronLeftIcon, RestoreIcon, TrashIcon } from './Icons'

const daysLeft = (note: Note) => Math.ceil(((note.deletedAt ?? 0) + TRASH_DAYS * 86_400_000 - Date.now()) / 86_400_000)

export function TrashView({
  notes,
  onRestore,
  onDeleteForever,
  onClose
}: {
  notes: Note[]
  onRestore: (id: string) => void
  onDeleteForever: (ids: string[]) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [confirm, setConfirm] = useState<string[] | null>(null)
  useEscape(onClose)

  return (
    <motion.div
      className="editor-shell"
      initial={{ opacity: 0, x: 60 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 60, transition: { duration: 0.18 } }}
      transition={softSpring}
    >
      <div className="home">
        <header className="titlebar editor-bar">
          <motion.button type="button" className="back-btn" onClick={onClose} whileTap={{ scale: 0.94 }} transition={snappy}>
            <ChevronLeftIcon size={20} />
            <span>{t.back}</span>
          </motion.button>
          <div className="titlebar-actions">
            {notes.length > 0 && (
              <button type="button" className="btn danger small" onClick={() => setConfirm(notes.map((n) => n.id))}>
                {t.emptyTrash}
              </button>
            )}
          </div>
        </header>
        <div className="view-heading">
          <h1>{t.trash}</h1>
          <p>{t.trashHint}</p>
        </div>
        <main className="scroll-area">
          {notes.length === 0 ? (
            <EmptyState icon={<TrashIcon size={34} />} title={t.trashEmptyTitle} />
          ) : (
            <div className="trash-list">
              <AnimatePresence mode="popLayout" initial={false}>
                {notes.map((n) => {
                  const { title, preview } = cardText(n, t)
                  return (
                    <motion.div
                      key={n.id}
                      layout="position"
                      className="trash-row"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: 40, transition: { duration: 0.16 } }}
                      transition={spring}
                    >
                      <div className="trash-text">
                        <h3 className="card-title">{title}</h3>
                        <p className="one-line">{isLocked(n) ? t.lockedContent : preview || t.noContent}</p>
                      </div>
                      <span className="card-date">{t.daysLeft(daysLeft(n))}</span>
                      <IconButton label={t.restore} onClick={() => onRestore(n.id)}>
                        <RestoreIcon />
                      </IconButton>
                      <IconButton label={t.deleteForever} danger onClick={() => setConfirm([n.id])}>
                        <TrashIcon />
                      </IconButton>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>
          )}
        </main>
      </div>
      <Dialog
        open={confirm !== null}
        title={confirm && confirm.length > 1 ? t.emptyTrashTitle : t.deleteForeverTitle}
        body={t.deleteForeverBody}
        icon={<TrashIcon size={26} />}
        onDismiss={() => setConfirm(null)}
        actions={[
          { label: t.cancel, onClick: () => setConfirm(null) },
          {
            label: t.deleteForever,
            kind: 'danger',
            onClick: () => {
              if (confirm) onDeleteForever(confirm)
              setConfirm(null)
            }
          }
        ]}
      />
    </motion.div>
  )
}
