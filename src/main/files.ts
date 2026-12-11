// Files the user asks for: exporting notes as .txt/.md, and the .onepad backup.

import { promises as fs } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import { gunzip, gzip } from 'zlib'
import type { ExportFormat } from '../shared/types'
import type { Store } from './storage'

/** Turns a title into a name that is allowed on Windows and macOS. */
export function safeFileName(title: string, fallback: string): string {
  let name = title
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  name = [...name].slice(0, 80).join('').replace(/[. ]+$/, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) name = `_${name}`
  return name || fallback
}

/** Writes one file per note. Existing files are never overwritten: the new one gets a number. */
export async function exportNotes(store: Store, ids: string[], format: ExportFormat, folder: string, untitled: string): Promise<number> {
  let count = 0
  for (const id of ids) {
    const { title, content } = await store.textOf(id)
    const firstLine = content.split('\n').find((l) => l.trim()) ?? ''
    const base = safeFileName(title.trim() || firstLine, untitled)
    const heading = title.trim() ? `${format === 'md' ? '# ' : ''}${title.trim()}\n\n` : ''
    let text = (heading + content).replace(/\r\n/g, '\n')
    if (format === 'txt' && process.platform === 'win32') text = text.replace(/\n/g, '\r\n')
    for (let n = 1; ; n++) {
      try {
        await fs.writeFile(join(folder, `${base}${n > 1 ? ` (${n})` : ''}.${format}`), text, { encoding: 'utf8', flag: 'wx' })
        break
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n > 9999) throw err
      }
    }
    count++
  }
  return count
}

// ---------- backup ----------
// A .onepad file is compressed JSON. Locked notes in it are still encrypted; the others are readable.

export async function writeBackup(store: Store, file: string): Promise<number> {
  const data = await store.dump()
  const json = JSON.stringify({ app: 'OnePad', format: 1, createdAt: Date.now(), ...data })
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, await promisify(gzip)(json))
  await fs.rename(tmp, file)
  return data.items.length
}

export async function readBackup(source: string | Buffer): Promise<Record<string, unknown>> {
  let raw = typeof source === 'string' ? await fs.readFile(source) : source
  if (raw[0] === 0x1f && raw[1] === 0x8b) raw = await promisify(gunzip)(raw)
  const data = JSON.parse(raw.toString('utf8'))
  if (data?.app !== 'OnePad' || data.format !== 1) throw new Error('Not a OnePad backup')
  return data
}
