// Colour dots and tags: the picker inside a note, and the filter row on the overview.
import { AnimatePresence, motion } from 'motion/react'
import { useId, useState } from 'react'
import { COLOR_IDS, MAX_TAGS, MAX_TAG_LENGTH } from '../../../shared/types'
import type { ColorId } from '../../../shared/types'
import { useI18n } from '../lib/i18n'
import { bouncy, snappy } from '../lib/motion'
import { CheckIcon, XIcon } from './Icons'

export function ColorPicker({ value, onChange }: { value: ColorId | null; onChange: (c: ColorId | null) => void }) {
  const { t } = useI18n()
  return (
    <div className="color-picker" role="radiogroup" aria-label={t.color}>
      {[null, ...COLOR_IDS].map((c) => {
        const label = c ? t.colors[c] : t.noColor
        return (
          <motion.button
            key={c ?? 'none'}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={label}
            title={label}
            className={`color-dot ${c ? `c-${c}` : 'none'}`}
            onClick={() => onChange(c)}
            whileTap={{ scale: 0.8 }}
            transition={snappy}
          >
            {value === c && <CheckIcon size={11} />}
          </motion.button>
        )
      })}
    </div>
  )
}

export function TagEditor({ tags, allTags, onChange }: { tags: string[]; allTags: string[]; onChange: (tags: string[]) => void }) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const listId = useId()

  const add = (raw: string) => {
    const tag = raw.replace(/^#+/, '').trim().slice(0, MAX_TAG_LENGTH)
    setText('')
    if (tag && !tags.some((x) => x.toLowerCase() === tag.toLowerCase())) onChange([...tags, tag])
  }

  return (
    <div className="tag-editor">
      <AnimatePresence mode="popLayout" initial={false}>
        {tags.map((tag) => (
          <motion.span
            key={tag}
            layout="position"
            className="tag"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={bouncy}
          >
            {tag}
            <button type="button" aria-label={t.removeTag(tag)} title={t.removeTag(tag)} onClick={() => onChange(tags.filter((x) => x !== tag))}>
              <XIcon size={10} />
            </button>
          </motion.span>
        ))}
      </AnimatePresence>
      {tags.length < MAX_TAGS && (
        <input
          className="tag-input"
          list={listId}
          value={text}
          maxLength={MAX_TAG_LENGTH}
          placeholder={t.addTag}
          aria-label={t.addTag}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => add(text)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              add(text)
            } else if (e.key === 'Backspace' && !text && tags.length) {
              onChange(tags.slice(0, -1))
            } else if (e.key === 'Escape' && text) {
              e.stopPropagation()
              setText('')
            }
          }}
        />
      )}
      <datalist id={listId}>
        {allTags
          .filter((x) => !tags.includes(x))
          .map((x) => (
            <option key={x} value={x} />
          ))}
      </datalist>
    </div>
  )
}

export interface Filter {
  tags: string[]
  colors: ColorId[]
}
export const NO_FILTER: Filter = { tags: [], colors: [] }

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

export function FilterBar({
  tags,
  colors,
  filter,
  onChange
}: {
  tags: { name: string; count: number }[]
  colors: ColorId[]
  filter: Filter
  onChange: (f: Filter) => void
}) {
  const { t } = useI18n()
  if (!tags.length && !colors.length) return null
  const active = filter.tags.length + filter.colors.length > 0
  return (
    <div className="filter-bar">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          className={`color-dot c-${c} ${filter.colors.includes(c) ? 'selected' : ''}`}
          aria-pressed={filter.colors.includes(c)}
          aria-label={t.colors[c]}
          title={t.colors[c]}
          onClick={() => onChange({ ...filter, colors: toggle(filter.colors, c) })}
        />
      ))}
      {colors.length > 0 && tags.length > 0 && <span className="filter-sep" />}
      {tags.map(({ name: tag, count }) => (
        <motion.button
          key={tag}
          type="button"
          className={`tag filter ${filter.tags.includes(tag) ? 'selected' : ''}`}
          aria-pressed={filter.tags.includes(tag)}
          onClick={() => onChange({ ...filter, tags: toggle(filter.tags, tag) })}
          whileTap={{ scale: 0.93 }}
          transition={snappy}
        >
          {tag} <small>{count}</small>
        </motion.button>
      ))}
      {active && (
        <button type="button" className="link-btn" onClick={() => onChange(NO_FILTER)}>
          {t.clearFilter}
        </button>
      )}
    </div>
  )
}
