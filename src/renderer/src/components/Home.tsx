// The overview: title bar, search row, and the grid of note cards.
import { AnimatePresence, motion } from 'motion/react'
import { forwardRef, type RefObject } from 'react'
import type { Note, Settings } from '../../../shared/types'
import { fontCss } from '../lib/fonts'
import { useI18n } from '../lib/i18n'
import { bouncy, spring } from '../lib/motion'
import { shortcut } from '../lib/platform'
import { cardText, formatDate } from '../lib/text'
import { IconButton } from './Controls'
import { GearIcon, GridIcon, NoteIcon, PlusIcon, SearchIcon, SortIcon, StackIcon, TrashIcon, XIcon } from './Icons'

interface HomeProps {
  notes: Note[]
  totalCount: number
  query: string
  onQuery: (q: string) => void
  hiddenIds: string[]
  settings: Settings
  searchRef: RefObject<HTMLInputElement | null>
  fabRef: RefObject<HTMLButtonElement | null>
  onOpen: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onOpenSettings: () => void
  onToggleOnTop: () => void
}

export function Home(props: HomeProps) {
  const { t } = useI18n()
  const { notes, query, settings } = props
  const searching = query.trim() !== ''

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
          <IconButton label={t.alwaysOnTop} active={settings.alwaysOnTop} onClick={props.onToggleOnTop}>
            <StackIcon />
          </IconButton>
          <IconButton label={`${t.settings}`} onClick={props.onOpenSettings}>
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
        <IconButton label={`${t.sort} — ${t.comingSoon}`} disabled>
          <SortIcon />
        </IconButton>
        <IconButton label={`${t.view} — ${t.comingSoon}`} disabled>
          <GridIcon />
        </IconButton>
      </div>

      <main className="scroll-area">
        {notes.length === 0 ? (
          <EmptyState searching={searching} query={query} />
        ) : (
          <motion.div className="note-grid" layout transition={spring}>
            <AnimatePresence mode="popLayout" initial={false}>
              {notes.map((n) => (
                <NoteCard
                  key={n.id}
                  note={n}
                  hidden={props.hiddenIds.includes(n.id)}
                  defaultFont={settings.fontFamily}
                  onOpen={() => props.onOpen(n.id)}
                  onDelete={() => props.onDelete(n.id)}
                />
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </main>

      <motion.button
        ref={props.fabRef}
        type="button"
        className="fab"
        aria-label={`${t.newNote} (${shortcut('N')})`}
        title={`${t.newNote} (${shortcut('N')})`}
        onClick={props.onNew}
        initial={{ scale: 0, rotate: -90 }}
        animate={{ scale: 1, rotate: 0 }}
        whileHover={{ scale: 1.07 }}
        whileTap={{ scale: 0.9 }}
        transition={bouncy}
      >
        <PlusIcon size={24} />
      </motion.button>
    </div>
  )
}

function EmptyState({ searching, query }: { searching: boolean; query: string }) {
  const { t } = useI18n()
  return (
    <motion.div className="empty-state" initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring}>
      <div className="empty-icon">{searching ? <SearchIcon size={34} /> : <NoteIcon size={36} />}</div>
      <h2>{searching ? t.noResults(query.trim()) : t.emptyTitle}</h2>
      {!searching && <p>{t.emptyBody}</p>}
    </motion.div>
  )
}

interface CardProps {
  note: Note
  hidden: boolean
  defaultFont: Settings['fontFamily']
  onOpen: () => void
  onDelete: () => void
}

const NoteCard = forwardRef<HTMLDivElement, CardProps>(function NoteCard({ note, hidden, defaultFont, onOpen, onDelete }, ref) {
  const { t, lang } = useI18n()
  const { title, preview } = cardText(note, t)
  return (
    <motion.div
      ref={ref}
      layout
      data-note-id={note.id}
      className="note-card glass-card"
      style={{ visibility: hidden ? 'hidden' : 'visible' }}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      initial={{ opacity: 0, scale: 0.8, y: 20 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.8, filter: 'blur(6px)', transition: { duration: 0.22 } }}
      whileHover={{ y: -3 }}
      whileTap={{ scale: 0.97 }}
      transition={spring}
    >
      <h3 className="card-title">{title}</h3>
      <p className="card-preview" style={{ fontFamily: fontCss(note.fontFamily ?? defaultFont) }}>
        {preview || <span className="muted">{t.noContent}</span>}
      </p>
      <div className="card-footer">
        <span className="card-date">{formatDate(note.updatedAt, lang, t)}</span>
        <button
          type="button"
          className="card-delete"
          aria-label={t.deleteNote}
          title={t.deleteNote}
          onClick={(e) => {
            e.stopPropagation()
            onDelete()
          }}
        >
          <TrashIcon size={15} />
        </button>
      </div>
    </motion.div>
  )
})
