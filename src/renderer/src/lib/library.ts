// What the overview shows and in which order: notes, folders, and manual sorting.
import type { Folder, Library, Note, SortMode } from '../../../shared/types'
import type { Strings } from './i18n'
import { sortNotes } from './text'

export type Item = { kind: 'note'; id: string; note: Note } | { kind: 'folder'; id: string; folder: Folder; notes: Note[] }

/** Pinned notes always stay at the top, so dragging never mixes them with the rest. */
export const isPinned = (item: Item) => item.kind === 'note' && item.note.pinned

/** Sorts by the order the user dragged. Anything new (not dragged yet) comes first. */
function byOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const position = new Map(order.map((id, i) => [id, i]))
  return items
    .map((item, i) => ({ item, i, p: position.get(item.id) ?? -1 }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.item)
}

/**
 * The items of one place: the overview (folderId null) or the inside of a folder.
 * With `flat`, notes from every folder are listed directly (used for search and filters).
 */
export function buildItems(notes: Note[], library: Library, folderId: string | null, sort: SortMode, t: Strings, flat: boolean): Item[] {
  const known = new Set(library.folders.map((f) => f.id))
  const homeOf = (n: Note) => (n.folderId && known.has(n.folderId) ? n.folderId : null)
  const toItem = (note: Note): Item => ({ kind: 'note', id: note.id, note })
  const sorted = sortNotes(notes, sort === 'manual' ? 'created' : sort, t)
  if (flat && folderId === null) return sorted.map(toItem)

  const noteItems = sorted.filter((n) => homeOf(n) === folderId).map(toItem)
  const folderItems: Item[] =
    folderId === null
      ? library.folders.map((folder) => {
          const inside = sorted.filter((n) => homeOf(n) === folder.id)
          return { kind: 'folder', id: folder.id, folder, notes: sort === 'manual' ? byOrder(inside, library.order) : inside }
        })
      : []

  if (sort === 'manual') {
    const all = byOrder([...folderItems, ...noteItems], library.order)
    return [...all.filter(isPinned), ...all.filter((x) => !isPinned(x))]
  }
  return [...noteItems.filter(isPinned), ...folderItems, ...noteItems.filter((x) => !isPinned(x))]
}

/** Folder name suggestion: a tag both notes share, like phones name an app group. */
export const suggestFolderName = (a: Note, b: Note, t: Strings) => a.tags.find((x) => b.tags.includes(x)) ?? t.newFolder
