// Centered glass dialog with a spring entrance, used for confirmations.
import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { useEscape } from '../lib/escape'
import { bouncy } from '../lib/motion'

export interface DialogAction {
  label: string
  kind?: 'primary' | 'danger' | 'plain'
  onClick: () => void
}

export function Dialog({
  open,
  title,
  body,
  actions,
  onDismiss,
  icon
}: {
  open: boolean
  title: string
  body?: ReactNode
  actions: DialogAction[]
  onDismiss: () => void
  icon?: ReactNode
}) {
  useEscape(onDismiss, open)
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => e.target === e.currentTarget && onDismiss()}
        >
          <motion.div
            className="dialog glass-panel"
            role="alertdialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, scale: 0.86, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 6, transition: { duration: 0.14 } }}
            transition={bouncy}
          >
            {icon && <div className="dialog-icon">{icon}</div>}
            <h2>{title}</h2>
            {body && <p>{body}</p>}
            <div className={`dialog-actions ${actions.length > 2 ? 'stacked' : ''}`}>
              {actions.map((a, i) => (
                <motion.button
                  key={a.label}
                  type="button"
                  className={`btn ${a.kind ?? 'plain'}`}
                  onClick={a.onClick}
                  whileTap={{ scale: 0.95 }}
                  autoFocus={i === 0}
                >
                  {a.label}
                </motion.button>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
