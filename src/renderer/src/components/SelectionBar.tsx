// The bar at the bottom while choosing several notes: export, move to a folder, delete.
import { motion } from 'motion/react'
import type { ExportFormat, Folder } from '../../../shared/types'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { IconButton } from './Controls'
import { ExportIcon, FolderIcon, TagIcon, TrashIcon } from './Icons'
import { MenuButton } from './Menu'

export function SelectionBar({
  count,
  total,
  folders,
  onAll,
  onExport,
  onTag,
  onMove,
  onTrash,
  onDone
}: {
  count: number
  total: number
  folders: Folder[]
  onAll: () => void
  onExport: (format: ExportFormat) => void
  onTag: () => void
  onMove: (folderId: string | null | 'new') => void
  onTrash: () => void
  onDone: () => void
}) {
  const { t } = useI18n()
  return (
    <div className="selection-layer">
      <motion.div
        className="selection-bar glass-panel"
        role="toolbar"
        aria-label={t.selectNotes}
        initial={{ y: 80, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 80, opacity: 0, transition: { duration: 0.18 } }}
        transition={bouncy}
      >
        <span className="selection-count">{t.selectedCount(count)}</span>
        <button type="button" className="link-btn" onClick={onAll}>
          {count === total && total > 0 ? t.selectNone : t.selectAll}
        </button>
        <span className="filter-sep" />
        <IconButton label={t.tagNotes} disabled={!count} onClick={onTag}>
          <TagIcon />
        </IconButton>
        <MenuButton<string>
          label="Export"
          icon={<ExportIcon />}
          disabled={!count}
          up
          value=""
          options={[
            { value: 'txt', label: t.exportTxt },
            { value: 'md', label: t.exportMd }
          ]}
          onChange={(v) => onExport(v as ExportFormat)}
        />
        <MenuButton<string>
          label={t.moveToFolder}
          icon={<FolderIcon />}
          disabled={!count}
          up
          value=""
          options={[
            ...folders.map((f) => ({ value: f.id, label: f.name || t.folder })),
            { value: 'new', label: `+ ${t.newFolder}` },
            { value: '', label: t.removeFromFolder }
          ]}
          onChange={(v) => onMove(v || null)}
        />
        <IconButton label={`${t.deleteNote} (Delete)`} danger disabled={!count} onClick={onTrash}>
          <TrashIcon />
        </IconButton>
        <button type="button" className="btn primary small" onClick={onDone}>
          {t.done}
        </button>
      </motion.div>
    </div>
  )
}
