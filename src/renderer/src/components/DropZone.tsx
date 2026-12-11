// "Drop to add as notes": shown over the window while files are dragged in from outside.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { DownloadIcon } from './Icons'

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false

/** The folder card under the mouse, if any: files dropped there go into that folder. */
const folderAt = (e: DragEvent) =>
  document
    .elementsFromPoint(e.clientX, e.clientY)
    .map((el) => el.closest<HTMLElement>('.folder-card[data-item-id]'))
    .find(Boolean) ?? null

export function DropZone({ onFiles }: { onFiles: (data: DataTransfer, folderId: string | null) => unknown }) {
  const { t } = useI18n()
  const [over, setOver] = useState<{ folder: string | null } | null>(null)
  const handler = useRef(onFiles)
  handler.current = onFiles

  useEffect(() => {
    let target: HTMLElement | null = null
    const aim = (next: HTMLElement | null) => {
      if (next === target) return
      target?.classList.remove('drag-target')
      next?.classList.add('drag-target')
      target = next
    }
    const stop = () => {
      aim(null)
      setOver(null)
    }
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault() // says "yes, you can drop here"
      e.dataTransfer!.dropEffect = 'copy'
      aim(folderAt(e))
      const folder = target?.querySelector('.card-title')?.textContent ?? null
      setOver((prev) => (prev && prev.folder === folder ? prev : { folder }))
    }
    const onLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) stop() // left the window
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      const folderId = folderAt(e)?.dataset.itemId ?? null
      stop()
      handler.current(e.dataTransfer!, folderId)
    }
    // In the capture phase, so the text box of an open note does not take the file first.
    window.addEventListener('dragenter', onOver, true)
    window.addEventListener('dragover', onOver, true)
    window.addEventListener('dragleave', onLeave, true)
    window.addEventListener('drop', onDrop, true)
    return () => {
      stop()
      window.removeEventListener('dragenter', onOver, true)
      window.removeEventListener('dragover', onOver, true)
      window.removeEventListener('dragleave', onLeave, true)
      window.removeEventListener('drop', onDrop, true)
    }
  }, [])

  return (
    <AnimatePresence>
      {over && (
        <motion.div className="drop-zone" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
          <motion.div
            className="drop-label glass-panel"
            initial={{ y: 40, scale: 0.85 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 20, scale: 0.92 }}
            transition={bouncy}
          >
            <DownloadIcon size={22} />
            <span>
              <b>{over.folder ? t.dropIntoFolder(over.folder) : t.dropToAdd}</b>
              <small>{t.dropKinds}</small>
            </span>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
