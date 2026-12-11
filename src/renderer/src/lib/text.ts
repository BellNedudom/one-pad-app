// Text helpers: Thai-aware counting, searching, previews and dates.
import type { Language, Note, SortMode } from '../../../shared/types'
import type { Strings } from './i18n'

// Intl.Segmenter knows where Thai words end, even though Thai has no spaces between words.
const wordSegmenter = new Intl.Segmenter('th', { granularity: 'word' })
const graphemeSegmenter = new Intl.Segmenter('th', { granularity: 'grapheme' })

function countLineWords(text: string): number {
  let n = 0
  for (const s of wordSegmenter.segment(text)) if (s.isWordLike) n++
  return n
}

/** Characters as people see them: a consonant with its vowel/tone marks counts once. */
function countLineChars(text: string): number {
  let n = 0
  for (const _ of graphemeSegmenter.segment(text)) n++
  return n
}

export interface Counts {
  words: number
  chars: number
}

/**
 * Counts words and characters (without line breaks). Remembers the result per line, so while
 * typing only the line that changed is counted again, however long the note is.
 */
export function makeCounter(): (text: string) => Counts {
  let known = new Map<string, Counts>()
  return (text) => {
    const now = new Map<string, Counts>()
    const total = { words: 0, chars: 0 }
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue
      const c = now.get(line) ?? known.get(line) ?? { words: countLineWords(line), chars: countLineChars(line) }
      now.set(line, c)
      total.words += c.words
      total.chars += c.chars
    }
    known = now
    return total
  }
}

export const isNoteEmpty = (n: Pick<Note, 'title' | 'content'>) => n.title.trim() === '' && n.content.trim() === ''

/** Normalises text for searching: same Unicode form, no invisible characters, common Thai typing slips fixed. */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[​-‍﻿]/g, '') // zero-width characters often pasted along with Thai text
    .replace(/เเ/g, 'แ') // เ + เ typed instead of แ
    .replace(/ํา/g, 'ำ') // ํ + า typed instead of ำ
    .toLocaleLowerCase()
}

/** Searchable text per note. A changed note is a new object, so this never goes stale. */
const searchable = new WeakMap<Note, string[]>()
function searchText(note: Note): string[] {
  let parts = searchable.get(note)
  if (!parts) searchable.set(note, (parts = [note.title, note.content, ...note.tags.map((tag) => '#' + tag)].map(normalizeForSearch)))
  return parts
}

export function noteMatches(note: Note, query: string): boolean {
  const q = normalizeForSearch(query.trim())
  if (!q) return true
  return searchText(note).some((part) => part.includes(q))
}

/** Has a lock, and has not been unlocked since OnePad was opened. */
export const isLocked = (n: Note): boolean => n.lock !== null && !n.lock.open

/** The first lines that are not empty, until there are enough characters. Does not read the rest of a long note. */
function firstLines(text: string, enough: number): string[] {
  const out: string[] = []
  let chars = 0
  for (let at = 0; at < text.length && chars < enough; ) {
    const end = text.indexOf('\n', at)
    const line = text.slice(at, end < 0 ? undefined : end).trim()
    if (line) {
      out.push(line)
      chars += line.length + 1
    }
    if (end < 0) break
    at = end + 1
  }
  return out
}

/** Title and preview text shown on a card. Without a title, the first line becomes the title. */
export function cardText(note: Note, t: Strings): { title: string; preview: string } {
  // The overview does not have the text of a locked note, and must not hint at it either.
  if (isLocked(note)) return { title: (note.lock!.showTitle && note.title.trim()) || t.lockedNote, preview: '' }
  const title = note.title.trim()
  const lines = firstLines(note.content, title ? 400 : 600)
  if (title) return { title, preview: lines.join(' ').slice(0, 400) }
  if (!lines.length) return { title: t.untitled, preview: '' }
  // A first line that fills everything: look further for the preview.
  const rest = lines.length > 1 ? lines.slice(1) : firstLines(note.content, lines[0].length + 400).slice(1)
  return { title: lines[0].slice(0, 200), preview: rest.join(' ').slice(0, 400) }
}

// Thai dictionary order (เ แ โ ใ ไ are sorted by the consonant after them), then A–Z; "2" before "10".
const collator = new Intl.Collator(['th', 'en'], { numeric: true, sensitivity: 'base' })

/** Pinned notes always come first. */
export function sortNotes(notes: Note[], mode: Exclude<SortMode, 'manual'>, t: Strings): Note[] {
  const titles = mode === 'az' || mode === 'za' ? new Map(notes.map((n) => [n.id, cardText(n, t).title])) : new Map<string, string>()
  const byTitle = (a: Note, b: Note) => collator.compare(titles.get(a.id)!, titles.get(b.id)!)
  const compare = {
    updated: (a: Note, b: Note) => b.updatedAt - a.updatedAt,
    created: (a: Note, b: Note) => b.createdAt - a.createdAt,
    az: byTitle,
    za: (a: Note, b: Note) => byTitle(b, a)
  }[mode]
  return notes.slice().sort((a, b) => Number(b.pinned) - Number(a.pinned) || compare(a, b) || b.updatedAt - a.updatedAt)
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

// Making a formatter is slow, using one is fast.
const formatters = new Map<string, Intl.DateTimeFormat>()
function format(ms: number, lang: Language, kind: 'time' | 'day' | 'year'): string {
  const key = lang + kind
  let f = formatters.get(key)
  if (!f) {
    const options: Intl.DateTimeFormatOptions =
      kind === 'time' ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: kind === 'year' ? 'numeric' : undefined }
    formatters.set(key, (f = new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-US', options)))
  }
  return f.format(ms)
}

/** "วันนี้ 14:30", "เมื่อวาน 09:12", "8 ธ.ค. 2569" */
export function formatDate(ms: number, lang: Language, t: Strings): string {
  const d = new Date(ms)
  const now = new Date()
  const time = format(ms, lang, 'time')
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (dayDiff === 0) return `${t.today} ${time}`
  if (dayDiff === 1) return `${t.yesterday} ${time}`
  return format(ms, lang, d.getFullYear() === now.getFullYear() ? 'day' : 'year')
}

/** Like formatDate, but always with the time. */
export function formatDateTime(ms: number, lang: Language, t: Strings): string {
  const day = formatDate(ms, lang, t)
  const time = format(ms, lang, 'time')
  return day.endsWith(time) ? day : `${day} ${time}`
}

/** A note without its secrets, for when it is locked again. */
export const redact = (n: Note): Note => (n.lock ? { ...n, title: n.lock.showTitle ? n.title : '', content: '', lock: { ...n.lock, open: false } } : n)

/** A note in a folder that is locked again: nothing of it is shown, not even the title. */
export const conceal = (n: Note): Note => ({
  ...n,
  title: '',
  content: '',
  lock: n.lock ? { ...n.lock, open: false } : { kind: 'pin', hint: null, device: false, recovery: false, showTitle: false, byFolder: true, open: false }
})

export function blankNote(folderId: string | null): Note {
  const now = Date.now()
  return {
    id: newId(),
    title: '',
    content: '',
    createdAt: now,
    updatedAt: now,
    fontFamily: null,
    fontSize: null,
    autoSave: null,
    pinned: false,
    color: null,
    tags: [],
    folderId,
    deletedAt: null,
    lock: null
  }
}

export const newId = () => crypto.randomUUID()
