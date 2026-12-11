// Tags for one or several notes at once, opened from the right-click menu or the selection bar.
import { motion } from 'motion/react'
import { useState } from 'react'
import { MAX_TAG_LENGTH } from '../../../shared/types'
import type { Note } from '../../../shared/types'
import { useI18n } from '../lib/i18n'
import { bouncy } from '../lib/motion'
import { cardText } from '../lib/text'
import { CheckIcon, MinusIcon, TagIcon } from './Icons'
import { Sheet } from './Lock'

export function TagSheet({
  notes,
  allTags,
  onSet,
  onClose
}: {
  notes: Note[]
  allTags: string[]
  /** Puts a tag on all of the notes, or takes it off all of them. Applies right away. */
  onSet: (tag: string, on: boolean) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const count = (tag: string) => notes.filter((n) => n.tags.includes(tag)).length

  const add = () => {
    const typed = text.replace(/^#+/, '').trim().slice(0, MAX_TAG_LENGTH)
    setText('')
    // "Work" and "work" are the same tag.
    if (typed) onSet(allTags.find((x) => x.toLowerCase() === typed.toLowerCase()) ?? typed, true)
  }

  return (
    <Sheet label={t.tagNotes} onClose={onClose}>
      <div className="dialog-icon tag-sheet-icon">
        <TagIcon size={26} />
      </div>
      <h2>{t.tagNotes}</h2>
      <p className="lock-sub">{notes.length === 1 ? cardText(notes[0], t).title : t.notesCount(notes.length)}</p>
      {allTags.length > 0 && (
        <div className="tag-choices">
          {allTags.map((tag) => {
            const n = count(tag)
            const all = n === notes.length
            return (
              <motion.button
                key={tag}
                type="button"
                className={`tag filter ${all ? 'selected' : n ? 'partly' : ''}`}
                role="checkbox"
                aria-checked={all ? true : n ? 'mixed' : false}
                onClick={() => onSet(tag, !all)}
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                whileTap={{ scale: 0.93 }}
                transition={bouncy}
              >
                {all ? <CheckIcon size={12} /> : n ? <MinusIcon size={12} /> : null}
                {tag}
              </motion.button>
            )
          })}
        </div>
      )}
      <input
        className="text-field hint"
        value={text}
        maxLength={MAX_TAG_LENGTH}
        placeholder={t.newTagPlaceholder}
        aria-label={t.newTagPlaceholder}
        spellCheck={false}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (text.trim()) add()
          else onClose()
        }}
      />
      <div className="dialog-actions">
        <button type="button" className="btn plain" onClick={add} disabled={!text.trim()}>
          {t.addTagButton}
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            add()
            onClose()
          }}
        >
          {t.done}
        </button>
      </div>
    </Sheet>
  )
}
