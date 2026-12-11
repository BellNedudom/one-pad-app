// The overview: title bar, search row, filters, and the note cards.
import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode, RefObject } from 'react'
import type { ColorId, Folder, Settings, SortMode, ViewMode } from '../../../shared/types'
import { useI18n } from '../lib/i18n'
import type { Item } from '../lib/library'
import { bouncy, spring } from '../lib/motion'
import { shortcut } from '../lib/platform'
import { IconButton } from './Controls'
import { FolderHeading } from './FolderHeading'
import {
  CompactIcon,
  FolderIcon,
  GearIcon,
  GridIcon,
  ListIcon,
  NoteIcon,
  PlusIcon,
  SearchIcon,
  SelectIcon,
  SortIcon,
  StackIcon,
  TrashIcon,
  XIcon
} from './Icons'
import { FilterBar, type Filter } from './Labels'
import { MenuButton } from './Menu'
import { NoteGrid, type GridActions } from './NoteGrid'

interface HomeProps {
  items: Item[]
  folders: Folder[]
  /** The folder being shown, or null for the overview. */
  folder: Folder | null
  /** Start with the folder name selected, ready to type. */
  nameFolder: boolean
  onLeaveFolder: () => void
  onRenameFolder: (id: string, name: string) => void
  onLockFolder: (id: string) => void
  /** Cards can be dragged (not while searching or filtering). */
  canDrag: boolean
  actions: GridActions
  selected: ReadonlySet<string> | null
  onSelectMode: () => void
  /** Replaces the + button while choosing notes. */
  selectionBar: ReactNode
  /** Shown between the search row and the notes (new version available). */
  banner: ReactNode
  totalCount: number
  trashCount: number
  query: string
  onQuery: (q: string) => void
  tags: { name: string; count: number }[]
  colors: ColorId[]
  filter: Filter
  onFilter: (f: Filter) => void
  hiddenIds: string[]
  settings: Settings
  searchRef: RefObject<HTMLInputElement | null>
  fabRef: RefObject<HTMLButtonElement | null>
  onNew: () => void
  onOpenTrash: () => void
  onOpenSettings: () => void
  onSettings: (patch: Partial<Settings>) => void
}

const VIEW_ICONS = { grid: GridIcon, list: ListIcon, compact: CompactIcon }

export function Home(props: HomeProps) {
  const { t } = useI18n()
  const { items, query, settings, filter, folder } = props
  const filtering = filter.tags.length + filter.colors.length > 0
  const searching = query.trim() !== '' || filtering
  const ViewIcon = VIEW_ICONS[settings.view]

  return (
    <div className="home">
      <header className="titlebar">
        <div className="titlebar-title">
          <span className="app-name">{t.appName}</span>
          <motion.span key={props.totalCount} className="note-count" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
            {t.notesCount(props.totalCount)}
          </motion.span>
        </div>
        <div className="titlebar-actions">
          <IconButton label={t.alwaysOnTop} active={settings.alwaysOnTop} onClick={() => props.onSettings({ alwaysOnTop: !settings.alwaysOnTop })}>
            <StackIcon />
          </IconButton>
          <IconButton label={t.selectNotes} active={props.selected !== null} onClick={props.onSelectMode}>
            <SelectIcon />
          </IconButton>
          <IconButton label={props.trashCount ? `${t.trash} (${props.trashCount})` : t.trash} onClick={props.onOpenTrash}>
            <TrashIcon />
          </IconButton>
          <IconButton label={t.settings} onClick={props.onOpenSettings}>
            <GearIcon />
          </IconButton>
        </div>
      </header>

      <div className="toolbar-row">
        <label className="search-field">
          <SearchIcon size={16} />
          <input
            ref={props.searchRef}
            type="text"
            value={query}
            placeholder={t.searchPlaceholder}
            onChange={(e) => props.onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation()
                props.onQuery('')
              }
            }}
            spellCheck={false}
          />
          <AnimatePresence>
            {query ? (
              <motion.button
                type="button"
                className="search-clear"
                aria-label="clear"
                onClick={() => props.onQuery('')}
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0 }}
                transition={bouncy}
              >
                <XIcon size={11} />
              </motion.button>
            ) : (
              <motion.kbd key="kbd" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {shortcut('F')}
              </motion.kbd>
            )}
          </AnimatePresence>
        </label>
        <MenuButton<SortMode>
          label={t.sort}
          icon={<SortIcon />}
          value={settings.sort}
          onChange={(sort) => props.onSettings({ sort })}
          options={[
            { value: 'updated', label: t.sortUpdated },
            { value: 'created', label: t.sortCreated },
            { value: 'az', label: t.sortAZ },
            { value: 'za', label: t.sortZA },
            { value: 'manual', label: t.sortManual }
          ]}
        />
        <MenuButton<ViewMode>
          label={t.view}
          icon={<ViewIcon />}
          value={settings.view}
          onChange={(view) => props.onSettings({ view })}
          options={[
            { value: 'grid', label: t.viewGrid, icon: <GridIcon size={16} /> },
            { value: 'list', label: t.viewList, icon: <ListIcon size={16} /> },
            { value: 'compact', label: t.viewCompact, icon: <CompactIcon size={16} /> }
          ]}
        />
      </div>

      {props.banner}

      <AnimatePresence initial={false}>
        {folder && (
          <FolderHeading
            key={folder.id}
            folder={folder}
            autoName={props.nameFolder}
            onBack={props.onLeaveFolder}
            onRename={(name) => props.onRenameFolder(folder.id, name)}
            onLock={() => props.onLockFolder(folder.id)}
          />
        )}
      </AnimatePresence>

      <FilterBar tags={props.tags} colors={props.colors} filter={filter} onChange={props.onFilter} />

      <main className="scroll-area">
        {items.length === 0 ? (
          <EmptyState
            icon={searching ? <SearchIcon size={34} /> : folder ? <FolderIcon size={34} /> : <NoteIcon size={36} />}
            title={query.trim() ? t.noResults(query.trim()) : filtering ? t.noFilterResults : folder ? t.folderEmpty : t.emptyTitle}
            body={searching ? undefined : folder ? t.folderEmptyBody : t.emptyBody}
          />
        ) : (
          <NoteGrid
            key={folder?.id ?? 'home'}
            items={items}
            folders={props.folders}
            insideFolder={folder !== null}
            query={query}
            settings={settings}
            hiddenIds={props.hiddenIds}
            canDrag={props.canDrag}
            selected={props.selected}
            actions={props.actions}
          />
        )}
      </main>

      <AnimatePresence>{props.selectionBar}</AnimatePresence>
      <motion.button
        ref={props.fabRef}
        type="button"
        className="fab"
        aria-label={`${t.newNote} (${shortcut('N')})`}
        title={`${t.newNote} (${shortcut('N')})`}
        onClick={props.onNew}
        initial={{ scale: 0, rotate: -90 }}
        animate={props.selected ? { scale: 0, rotate: -90 } : { scale: 1, rotate: 0 }}
        inert={props.selected ? true : undefined}
        whileHover={{ scale: 1.07 }}
        whileTap={{ scale: 0.9 }}
        transition={bouncy}
      >
        <PlusIcon size={24} />
      </motion.button>
    </div>
  )
}

export function EmptyState({ icon, title, body }: { icon: React.ReactNode; title: string; body?: string }) {
  return (
    <motion.div className="empty-state" initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}>
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      {body && <p>{body}</p>}
    </motion.div>
  )
}
