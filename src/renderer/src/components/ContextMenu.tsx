// The right-click menu on cards. An entry with children opens a second page.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEscape } from '../lib/escape'
import { bouncy } from '../lib/motion'
import { useOutsideClick } from './Menu'

export interface MenuEntry {
  label: string
  danger?: boolean
  onClick?: () => void
  children?: MenuEntry[]
}

interface Point {
  x: number
  y: number
}

export function ContextMenu({ at, entries, onClose }: { at: Point | null; entries: MenuEntry[]; onClose: () => void }) {
  return createPortal(
    <AnimatePresence>{at && <Panel key={`${at.x},${at.y}`} at={at} entries={entries} onClose={onClose} />}</AnimatePresence>,
    document.body
  )
}

function Panel({ at, entries, onClose }: { at: Point; entries: MenuEntry[]; onClose: () => void }) {
  const ref = useOutsideClick(true, onClose)
  const close = useRef(onClose)
  close.current = onClose
  const [page, setPage] = useState(entries)
  const [pos, setPos] = useState({ left: at.x, top: at.y })
  useEscape(onClose)

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setPos({
      left: Math.max(8, Math.min(at.x, window.innerWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(at.y, window.innerHeight - el.offsetHeight - 8))
    })
    el.querySelector('button')?.focus({ preventScroll: true })
  }, [at, page, ref])

  useEffect(() => {
    const onAway = () => close.current()
    window.addEventListener('blur', onAway)
    window.addEventListener('resize', onAway)
    return () => {
      window.removeEventListener('blur', onAway)
      window.removeEventListener('resize', onAway)
    }
  }, [])

  return (
    <motion.div
      ref={ref}
      className="menu context glass-panel"
      role="menu"
      style={pos}
      initial={{ opacity: 0, scale: 0.88 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.1 } }}
      transition={bouncy}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const all = [...e.currentTarget.querySelectorAll('button')]
        const i = all.indexOf(document.activeElement as HTMLButtonElement)
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
      }}
    >
      {page.map((entry, i) => (
        <button
          key={`${i}-${entry.label}`}
          type="button"
          role="menuitem"
          className={`menu-item ${entry.danger ? 'danger' : ''}`}
          onClick={() => {
            if (entry.children) return setPage(entry.children)
            onClose()
            entry.onClick?.()
          }}
        >
          <span>{entry.label}</span>
        </button>
      ))}
    </motion.div>
  )
}
