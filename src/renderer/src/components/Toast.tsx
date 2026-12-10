// A short message at the bottom of the window, optionally with an "undo" button.
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { bouncy } from '../lib/motion'

export interface ToastMessage {
  text: string
  action?: { label: string; onClick: () => void }
}

export function useToast() {
  const [toast, setToast] = useState<(ToastMessage & { key: number }) | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const show = useCallback((message: ToastMessage) => {
    clearTimeout(timer.current)
    setToast({ ...message, key: Date.now() })
    timer.current = setTimeout(() => setToast(null), message.action ? 6000 : 3000)
  }, [])
  const hide = useCallback(() => setToast(null), [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { toast, show, hide }
}

export function Toast({ toast, onHide }: { toast: (ToastMessage & { key: number }) | null; onHide: () => void }) {
  return (
    <div className="toast-layer" role="status">
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div
            key={toast.key}
            className="toast glass-panel"
            initial={{ opacity: 0, y: 30, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95, transition: { duration: 0.15 } }}
            transition={bouncy}
          >
            <span>{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  toast.action!.onClick()
                  onHide()
                }}
              >
                {toast.action.label}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
