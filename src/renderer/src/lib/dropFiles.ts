// Reads files that were dropped on the window and turns them into notes.

const TEXT_FILE = /\.(txt|text|md|markdown)$/i
const BACKUP_FILE = /\.onepad$/i
const MAX_TEXT_BYTES = 5 * 1024 * 1024
const MAX_FILES = 2000

export interface DroppedNote {
  title: string
  content: string
  createdAt: number
  /** Name of the dropped folder it came from, or null for a single file. */
  folder: string | null
}

export interface Dropped {
  notes: DroppedNote[]
  backups: File[]
  /** How many files OnePad cannot read. */
  skipped: number
}

/**
 * Text files come in different encodings. Newer ones are UTF-8 or UTF-16; Thai files from
 * older Windows programs are usually Windows-874.
 */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  if (bytes.includes(0)) return null // not text at all
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-874').decode(bytes)
  }
}

/** The file name becomes the title. A file exported by OnePad starts with its title, which is then not repeated. */
export function toNote(fileName: string, text: string): { title: string; content: string } {
  const name = fileName.replace(TEXT_FILE, '').normalize('NFC')
  const content = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  const heading = /^([^\n]+)(?:\n\n?|$)/.exec(content)
  if (heading) {
    const rest = content.slice(heading[0].length)
    const markdown = /\.(md|markdown)$/i.test(fileName) && /^# +(.+)$/.exec(heading[1])
    if (markdown) return { title: markdown[1].trim(), content: rest }
    if (heading[1].trim() === name) return { title: name, content: rest }
  }
  return { title: name, content }
}

const entriesIn = async (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
  const reader = dir.createReader()
  const all: FileSystemEntry[] = []
  for (;;) {
    // The browser hands out a folder in batches of 100.
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) return all
    all.push(...batch)
  }
}

export async function readDrop(data: DataTransfer): Promise<Dropped> {
  // Everything has to be taken out before the first await: the browser empties `data` right after the drop.
  const picked = [...data.items]
    .filter((i) => i.kind === 'file')
    .map((i) => ({ entry: i.webkitGetAsEntry(), file: i.getAsFile() }))

  const files: { file: File; folder: string | null }[] = []
  const walk = async (dir: FileSystemDirectoryEntry, folder: string): Promise<void> => {
    for (const e of await entriesIn(dir)) {
      if (files.length >= MAX_FILES) return
      if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, folder)
      else files.push({ file: await new Promise<File>((resolve, reject) => (e as FileSystemFileEntry).file(resolve, reject)), folder })
    }
  }
  for (const { entry, file } of picked) {
    if (entry?.isDirectory) await walk(entry as FileSystemDirectoryEntry, entry.name)
    else if (file) files.push({ file, folder: null })
  }

  const result: Dropped = { notes: [], backups: [], skipped: 0 }
  for (const { file, folder } of files) {
    if (BACKUP_FILE.test(file.name)) {
      result.backups.push(file)
      continue
    }
    const text = TEXT_FILE.test(file.name) && file.size <= MAX_TEXT_BYTES ? decodeText(new Uint8Array(await file.arrayBuffer())) : null
    if (text === null) result.skipped++
    else result.notes.push({ ...toNote(file.name, text), createdAt: file.lastModified, folder })
  }
  return result
}
