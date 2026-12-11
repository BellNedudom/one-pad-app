// Text helpers: Thai-aware counting, searching, previews and dates.
import type { Language, Note, SortMode } from '../../../shared/types'
import type { Strings } from './i18n'

// Intl.Segmenter knows where Thai words end, even though Thai has no spaces between words.
const wordSegmenter = new Intl.Segmenter('th', { granularity: 'word' })
const graphemeSegmenter = new Intl.Segmenter('th', { granularity: 'grapheme' })

export function countWords(text: string): number {
  let n = 0
  for (const s of wordSegmenter.segment(text)) if (s.isWordLike) n++
  return n
}

/** Characters as people see them (a consonant with its vowel/tone marks counts once), without line breaks. */
export function countChars(text: string): number {
  let n = 0
  for (const s of graphemeSegmenter.segment(text)) if (s.segment !== '\n' && s.segment !== '\r\n') n++
  return n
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

export function noteMatches(note: Note, query: string): boolean {
  const q = normalizeForSearch(query.trim())
  if (!q) return true
  if (note.tags.some((tag) => normalizeForSearch('#' + tag).includes(q))) return true
  return normalizeForSearch(note.title).includes(q) || normalizeForSearch(note.content).includes(q)
}

/** Has a lock, and has not been unlocked since OnePad was opened. */
export const isLocked = (n: Note): boolean => n.lock !== null && !n.lock.open

/** Title and preview text shown on a card. Without a title, the first line becomes the title. */
export function cardText(note: Note, t: Strings): { title: string; preview: string } {
  // The overview does not have the text of a locked note, and must not hint at it either.
  if (isLocked(note)) return { title: (note.lock!.showTitle && note.title.trim()) || t.lockedNote, preview: '' }
  const lines = note.content.split(/\r?\n/).map((l) => l.trim())
  if (note.title.trim()) {
    return { title: note.title.trim(), preview: lines.filter(Boolean).join(' ').slice(0, 400) }
  }
  const firstIdx = lines.findIndex(Boolean)
  if (firstIdx < 0) return { title: t.untitled, preview: '' }
  return {
    title: lines[firstIdx].slice(0, 200),
    preview: lines.slice(firstIdx + 1).filter(Boolean).join(' ').slice(0, 400)
  }
}

// Thai dictionary order (เ แ โ ใ ไ are sorted by the consonant after them), then A–Z; "2" before "10".
const collator = new Intl.Collator(['th', 'en'], { numeric: true, sensitivity: 'base' })

/** Pinned notes always come first. */
export function sortNotes(notes: Note[], mode: Exclude<SortMode, 'manual'>, t: Strings): Note[] {
  const titles = new Map(notes.map((n) => [n.id, cardText(n, t).title]))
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

/** "วันนี้ 14:30", "เมื่อวาน 09:12", "8 ธ.ค. 2569" */
export function formatDate(ms: number, lang: Language, t: Strings): string {
  const locale = lang === 'th' ? 'th-TH' : 'en-US'
  const d = new Date(ms)
  const now = new Date()
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (dayDiff === 0) return `${t.today} ${time}`
  if (dayDiff === 1) return `${t.yesterday} ${time}`
  return d.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  })
}

/** Like formatDate, but always with the time. */
export function formatDateTime(ms: number, lang: Language, t: Strings): string {
  const day = formatDate(ms, lang, t)
  const time = new Date(ms).toLocaleTimeString(lang === 'th' ? 'th-TH' : 'en-US', { hour: '2-digit', minute: '2-digit' })
  return day.endsWith(time) ? day : `${day} ${time}`
}

/** A note without its secrets, for when it is locked again. */
export const redact = (n: Note): Note => (n.lock ? { ...n, title: n.lock.showTitle ? n.title : '', content: '', lock: { ...n.lock, open: false } } : n)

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
