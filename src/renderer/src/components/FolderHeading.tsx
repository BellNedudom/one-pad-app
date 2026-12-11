// Shown above the cards while inside a folder: back button, editable name, lock button,
// and the drop area for dragging a note back out.
import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { Folder } from '../../../shared/types'
import { useI18n } from '../lib/i18n'
import { snappy, spring } from '../lib/motion'
import { IconButton } from './Controls'
import { ChevronLeftIcon, LockIcon } from './Icons'

export function FolderHeading({
  folder,
  autoName,
  onBack,
  onRename,
  onLock
}: {
  folder: Folder
  autoName: boolean
  onBack: () => void
  onRename: (name: string) => void
  /** Set up a lock, or open its settings if there is one. */
  onLock: () => void
}) {
  const { t } = useI18n()
  const [name, setName] = useState(folder.name)
  const input = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)

  useEffect(() => setName(folder.name), [folder.name])
  useEffect(() => {
    if (!autoName) return
    const id = setTimeout(() => {
      input.current?.focus()
      input.current?.select()
    }, 80)
    return () => clearTimeout(id)
  }, [autoName])

  const commit = () => {
    const next = name.trim()
    if (!cancelled.current && next && next !== folder.name) onRename(next)
    else setName(folder.name)
    cancelled.current = false
  }

  return (
    <motion.div
      className="folder-heading"
      data-drop-out
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.1 } }}
      transition={spring}
    >
      <motion.button type="button" className="back-btn" onClick={onBack} whileTap={{ scale: 0.94 }} transition={snappy}>
        <ChevronLeftIcon size={20} />
        <span>{t.back}</span>
      </motion.button>
      <input
        ref={input}
        className="folder-name"
        value={name}
        maxLength={60}
        aria-label={t.folderName}
        spellCheck={false}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.stopPropagation()
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
      />
      <span className="drop-hint">{t.dropToRemove}</span>
      <IconButton label={folder.lock ? t.lockSettings : t.lockFolder} active={folder.lock !== null} onClick={onLock}>
        <LockIcon />
      </IconButton>
    </motion.div>
  )
}
