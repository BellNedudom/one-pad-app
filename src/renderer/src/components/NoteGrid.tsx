// The cards on the overview: notes and folders, dragging, and the right-click menu.
import { AnimatePresence, motion } from 'motion/react'
import { forwardRef, memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ExportFormat, Folder, Note, Settings } from '../../../shared/types'
import { fontCss } from '../lib/fonts'
import { useI18n } from '../lib/i18n'
import type { Item } from '../lib/library'
import { spring } from '../lib/motion'
import { cardText, formatDate, isLocked } from '../lib/text'
import { useCardDrag } from '../lib/useCardDrag'
import { useMarquee } from '../lib/useMarquee'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { CheckIcon, FolderIcon, LockIcon, PinIcon, TrashIcon, UnlockIcon } from './Icons'

/** With more cards than this, cards stop animating around each other so scrolling stays smooth. */
const ANIMATE_UP_TO = 120
/** Cards are added to the page in steps of this size while scrolling, so thousands of notes open instantly. */
const PAGE = 90

export interface GridActions {
  open: (id: string) => void
  openFolder: (id: string, rename?: boolean) => void
  ungroup: (id: string) => void
  /** Sets up a lock for a folder, or opens its settings if there is one. */
  lockFolder: (id: string) => void
  relockFolder: (id: string) => void
  /** Moves a locked folder with everything in it to the trash. */
  trashFolder: (id: string) => void
  trash: (ids: string[]) => void
  togglePin: (note: Note) => void
  lock: (id: string) => void
  /** Locks an unlocked note again. */
  relock: (id: string) => void
  /** Opens the tag dialog. */
  tag: (ids: string[]) => void
  exportNotes: (ids: string[], format: ExportFormat) => void
  /** Adds or removes a note from the selection (and starts selecting). */
  select: (id: string) => void
  /** Adds several cards to the selection (a folder stands for its notes). */
  selectMany: (ids: string[]) => void
  reorder: (ids: string[]) => void
  /** Puts a note on top of another note (makes a folder) or into a folder. */
  combine: (noteId: string, targetId: string) => void
  moveToFolder: (noteIds: string[], folderId: string | null | 'new') => void
}

export function NoteGrid({
  items,
  folders,
  insideFolder,
  query,
  settings,
  hiddenIds,
  canDrag,
  selected,
  actions
}: {
  items: Item[]
  folders: Folder[]
  insideFolder: boolean
  query: string
  settings: Settings
  hiddenIds: string[]
  canDrag: boolean
  /** Ids of the chosen notes, or null when not choosing. */
  selected: ReadonlySet<string> | null
  actions: GridActions
}) {
  const { t } = useI18n()
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  const today = new Date().toDateString()
  const [menu, setMenu] = useState<{ x: number; y: number; item: Item } | null>(null)
  const { drag, ghostRef, onPointerDown, onClickCapture } = useCardDrag({
    items,
    enabled: canDrag,
    canCombine: !insideFolder,
    axis: settings.view === 'list' ? 'y' : 'x',
    onReorder: actions.reorder,
    onCombine: actions.combine,
    onMoveOut: (id) => actions.moveToFolder([id], null)
  })
  const gridRef = useRef<HTMLDivElement>(null)
  const boxed = useMarquee({ gridRef, onSelect: actions.selectMany })

  const [limit, setLimit] = useState(PAGE)
  // A new search starts at the top again.
  const [lastQuery, setLastQuery] = useState(query)
  if (query !== lastQuery) {
    setLastQuery(query)
    setLimit(PAGE)
  }
  const end = useRef<HTMLDivElement>(null)
  const hasMore = items.length > limit
  useEffect(() => {
    if (!hasMore || !end.current) return
    const observer = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && setLimit((l) => l + PAGE), {
      root: end.current.closest('.scroll-area'),
      rootMargin: '900px'
    })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasMore, limit])

  const many = items.length > ANIMATE_UP_TO
  // Going from a huge list to a few results: drop the old cards at once instead of animating hundreds away.
  const lastCount = useRef(0)
  const heavy = many || lastCount.current > ANIMATE_UP_TO
  useEffect(() => {
    lastCount.current = items.length
  }, [items.length])
  const byId = new Map(items.map((i) => [i.id, i]))
  const shown = drag ? drag.order.flatMap((id) => byId.get(id) ?? []) : items

  const exportEntry = (ids: string[]): MenuEntry => ({
    label: t.exportMenu,
    children: [
      { label: t.exportTxt, onClick: () => actions.exportNotes(ids, 'txt') },
      { label: t.exportMd, onClick: () => actions.exportNotes(ids, 'md') }
    ]
  })
  const moveEntry = (ids: string[], except: string | null): MenuEntry => ({
    label: t.moveToFolder,
    children: [
      ...folders.filter((f) => f.id !== except).map((f) => ({ label: f.name || t.folder, onClick: () => actions.moveToFolder(ids, f.id) })),
      { label: `+ ${t.newFolder}`, onClick: () => actions.moveToFolder(ids, 'new') }
    ]
  })

  const entries = (item: Item): MenuEntry[] => {
    if (selected) {
      // While choosing, the menu is about everything that is chosen.
      const ids = [...new Set([...selected, item.id])]
      return [
        { label: t.tagMenu, onClick: () => actions.tag(ids) },
        exportEntry(ids),
        moveEntry(ids, null),
        { label: t.deleteSelected(ids.length), danger: true, onClick: () => actions.trash(ids) }
      ]
    }
    if (item.kind === 'folder') {
      const { lock } = item.folder
      const open: MenuEntry = { label: lock && !lock.open ? t.unlock : t.openItem, onClick: () => actions.openFolder(item.id) }
      const trash: MenuEntry = { label: t.trashFolder, danger: true, onClick: () => actions.trashFolder(item.id) }
      if (lock && !lock.open) return [open, trash]
      return [
        open,
        { label: t.rename, onClick: () => actions.openFolder(item.id, true) },
        ...(lock ? [{ label: t.lockNow, onClick: () => actions.relockFolder(item.id) }] : []),
        { label: lock ? t.lockSettingsMenu : t.lockFolderMenu, onClick: () => actions.lockFolder(item.id) },
        ...(item.notes.length ? [exportEntry(item.notes.map((n) => n.id))] : []),
        { label: t.ungroup, onClick: () => actions.ungroup(item.id) },
        ...(lock ? [trash] : [])
      ]
    }
    const { note } = item
    const inFolder = folders.some((f) => f.id === note.folderId)
    return [
      { label: t.openItem, onClick: () => actions.open(note.id) },
      { label: note.pinned ? t.unpin : t.pin, onClick: () => actions.togglePin(note) },
      { label: t.tagMenu, onClick: () => actions.tag([note.id]) },
      exportEntry([note.id]),
      ...(!note.lock
        ? [{ label: t.lockNoteMenu, onClick: () => actions.lock(note.id) }]
        : note.lock.open
          ? [{ label: t.lockNow, onClick: () => actions.relock(note.id) }]
          : []),
      moveEntry([note.id], note.folderId),
      ...(inFolder ? [{ label: t.removeFromFolder, onClick: () => actions.moveToFolder([note.id], null) }] : []),
      { label: t.selectNotes, onClick: () => actions.select(note.id) },
      { label: t.deleteNote, danger: true, onClick: () => actions.trash([note.id]) }
    ]
  }

  const content = (item: Item) =>
    item.kind === 'note' ? (
      <NoteContent
        note={item.note}
        defaultFont={settings.fontFamily}
        actions={actionsRef}
        today={today}
      />
    ) : (
      <FolderContent folder={item.folder} notes={item.notes} />
    )

  return (
    <>
      <div ref={gridRef} className={`note-grid view-${settings.view} ${many ? 'many' : ''}`} onClickCapture={onClickCapture}>
        <AnimatePresence mode={heavy ? 'sync' : 'popLayout'} initial={false}>
          {shown.slice(0, limit).map((item) => (
            <CardShell
              key={item.id}
              item={item}
              animateLayout={!many}
              hidden={hiddenIds.includes(item.id)}
              dragging={drag?.item.id === item.id}
              target={drag?.combineId === item.id}
              onPointerDown={(e) => onPointerDown(e, item)}
              selected={selected ? selected.has(item.id) : null}
              boxed={boxed?.has(item.id) ?? false}
              onMenu={(x, y) => {
                if (selected && !selected.has(item.id)) actions.select(item.id)
                setMenu({ x, y, item })
              }}
              onOpen={() => (selected ? actions.select(item.id) : item.kind === 'note' ? actions.open(item.id) : actions.openFolder(item.id))}
            >
              {content(item)}
            </CardShell>
          ))}
        </AnimatePresence>
      </div>
      {hasMore && <div ref={end} className="grid-end" />}
      {canDrag && !insideFolder && items.length > 1 && <p className="drag-hint">{t.dragHint}</p>}

      {drag &&
        createPortal(
          <div
            ref={ghostRef}
            className={`drag-ghost note-grid view-${settings.view} ${drag.combineId || drag.overOut ? 'shrink' : ''}`}
            style={{ width: drag.width, height: drag.height }}
          >
            <div className={cardClass(drag.item)}>{content(drag.item)}</div>
          </div>,
          document.body
        )}
      <ContextMenu at={menu} entries={menu ? entries(menu.item) : []} onClose={() => setMenu(null)} />
    </>
  )
}

const cardClass = (item: Item) =>
  item.kind === 'note'
    ? `note-card glass-card ${item.note.color ? `tinted c-${item.note.color}` : ''} ${item.note.pinned ? 'pinned' : ''} ${isLocked(item.note) ? 'locked' : ''}`
    : 'note-card glass-card folder-card'

interface ShellProps {
  item: Item
  animateLayout: boolean
  hidden: boolean
  dragging: boolean
  target: boolean
  /** Null when not choosing notes. */
  selected: boolean | null
  /** Inside the box that is being drawn. */
  boxed: boolean
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void
  onMenu: (x: number, y: number) => void
  onOpen: () => void
  children: ReactNode
}

/** The animated, focusable frame every card shares. */
const CardShell = forwardRef<HTMLDivElement, ShellProps>(function CardShell(
  { item, animateLayout, hidden, dragging, target, selected, boxed, onPointerDown, onMenu, onOpen, children },
  ref
) {
  return (
    <motion.div
      ref={ref}
      layout={animateLayout ? 'position' : false}
      data-item-id={item.id}
      data-note-id={item.kind === 'note' ? item.id : undefined}
      className={`${cardClass(item)} ${dragging ? 'drag-source' : ''} ${target ? 'drag-target' : ''} ${selected !== null ? 'choosing' : ''} ${selected || boxed ? 'chosen' : ''}`}
      style={{ visibility: hidden ? 'hidden' : 'visible' }}
      role={selected === null ? 'button' : 'checkbox'}
      aria-checked={selected ?? undefined}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onOpen()
        }
      }}
      initial={{ opacity: 0, scale: 0.8, y: 20 }}
      animate={{ opacity: dragging ? 0.3 : 1, scale: target ? 1.06 : 1, y: 0 }}
      exit={animateLayout ? { opacity: 0, scale: 0.8, transition: { duration: 0.2 } } : undefined}
      transition={spring}
    >
      {children}
      {selected !== null && <span className="choose-mark">{selected && <CheckIcon size={13} />}</span>}
    </motion.div>
  )
})

/** Memoised: with many notes on screen, only the cards whose note changed are drawn again. */
const NoteContent = memo(function NoteContent({
  note,
  defaultFont,
  actions
}: {
  note: Note
  defaultFont: Settings['fontFamily']
  actions: RefObject<GridActions>
  /** Only here so that "today" and "yesterday" are redrawn after midnight. */
  today: string
}) {
  const { t, lang } = useI18n()
  const { title, preview } = cardText(note, t)
  const pinLabel = note.pinned ? t.unpin : t.pin
  return (
    <>
      <h3 className="card-title">
        {note.lock && (note.lock.open ? <UnlockIcon size={14} className="title-lock open" /> : <LockIcon size={14} className="title-lock" />)}
        {title}
      </h3>
      {isLocked(note) ? (
        <LockedPreview />
      ) : (
        <p className="card-preview" style={{ fontFamily: fontCss(note.fontFamily ?? defaultFont) }}>
          {preview || <span className="muted">{t.noContent}</span>}
        </p>
      )}
      {note.tags.length > 0 && (
        <div className="card-tags">
          {note.tags.map((tag) => (
            <span key={tag} className="tag small">
              {tag}
            </span>
          ))}
        </div>
      )}
      <span className="card-date">{formatDate(note.updatedAt, lang, t)}</span>
      <div className="card-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`card-btn pin ${note.pinned ? 'on' : ''}`}
          aria-label={pinLabel}
          title={pinLabel}
          aria-pressed={note.pinned}
          onClick={() => actions.current.togglePin(note)}
        >
          <PinIcon size={15} />
        </button>
        <button type="button" className="card-btn danger" aria-label={t.deleteNote} title={t.deleteNote} onClick={() => actions.current.trash([note.id])}>
          <TrashIcon size={15} />
        </button>
      </div>
    </>
  )
})

/** Blurred made-up lines: pretty, and unrelated to the real text. */
function LockedPreview() {
  const { t } = useI18n()
  return (
    <div className="locked-preview" role="img" aria-label={t.lockedContent}>
      <span style={{ width: '88%' }} />
      <span style={{ width: '64%' }} />
      <span style={{ width: '76%' }} />
      <i>
        <LockIcon size={20} />
      </i>
    </div>
  )
}

function FolderContent({ folder, notes }: { folder: Folder; notes: Note[] }) {
  const { t } = useI18n()
  const { lock } = folder
  return (
    <>
      {lock && !lock.open ? (
        <LockedPreview />
      ) : (
        <div className="folder-minis" aria-hidden="true">
          {notes.slice(0, 4).map((n) => (
            <span key={n.id} className={`folder-mini ${n.color ? `c-${n.color} tinted` : ''}`}>
              {isLocked(n) && <LockIcon size={10} className="title-lock" />}
              {cardText(n, t).title}
            </span>
          ))}
        </div>
      )}
      <h3 className="card-title">
        <FolderIcon size={16} />
        <span>{folder.name || t.folder}</span>
        {lock && (lock.open ? <UnlockIcon size={14} /> : <LockIcon size={14} />)}
      </h3>
      <span className="card-date">{t.notesCount(notes.length)}</span>
    </>
  )
}
