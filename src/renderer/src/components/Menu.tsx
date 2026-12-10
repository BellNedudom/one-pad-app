// An icon button that opens a small glass menu with one selected option.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useEscape } from '../lib/escape'
import { bouncy } from '../lib/motion'
import { IconButton } from './Controls'
import { CheckIcon } from './Icons'

/** Closes something when the mouse is pressed outside of it. */
export function useOutsideClick(active: boolean, onOutside: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const cb = useRef(onOutside)
  cb.current = onOutside
  useEffect(() => {
    if (!active) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) cb.current()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [active])
  return ref
}

export function MenuButton<T extends string>({
  label,
  icon,
  value,
  options,
  onChange,
  up,
  disabled
}: {
  label: string
  icon: ReactNode
  value: T
  options: { value: T; label: string; icon?: ReactNode }[]
  onChange: (v: T) => void
  /** Open above the button. */
  up?: boolean
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useOutsideClick(open, () => setOpen(false))
  useEscape(() => setOpen(false), open)
  return (
    <div className="popover-anchor" ref={ref}>
      <IconButton label={label} onClick={() => setOpen((v) => !v)} active={open} disabled={disabled}>
        {icon}
      </IconButton>
      <AnimatePresence>
        {open && (
          <motion.div
            className={`menu glass-panel ${up ? 'up' : ''}`}
            role="menu"
            aria-label={label}
            initial={{ opacity: 0, scale: 0.85, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: -6, transition: { duration: 0.12 } }}
            transition={bouncy}
          >
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="menuitemradio"
                aria-checked={o.value === value}
                className="menu-item"
                onClick={() => {
                  onChange(o.value)
                  setOpen(false)
                }}
              >
                {o.icon}
                <span>{o.label}</span>
                {o.value === value && value !== '' && <CheckIcon size={14} className="menu-check" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
