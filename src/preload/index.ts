// Bridge between the UI and the main process. The UI can only do what is listed here.

import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { MenuCommand, OnePadApi, Settings } from '../shared/types'

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, value: T) => cb(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: OnePadApi = {
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('app:info'),
  listNotes: () => ipcRenderer.invoke('notes:list'),
  saveNote: (note, options) => ipcRenderer.invoke('notes:save', note, options),
  updateMeta: (id, patch) => ipcRenderer.invoke('notes:meta', id, patch),
  deleteNote: (id) => ipcRenderer.invoke('notes:delete', id),
  listVersions: (id) => ipcRenderer.invoke('notes:versions', id),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  saveLibrary: (library) => ipcRenderer.invoke('library:save', library),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  onSettingsChanged: (cb) => listen<Settings>('settings:changed', cb),
  onCloseRequested: (cb) => listen<void>('app:close-requested', () => cb()),
  onMenuCommand: (cb) => listen<MenuCommand>('menu:command', cb),
  closeAck: () => ipcRenderer.send('app:close-ack'),
  closeOk: () => ipcRenderer.send('app:close-ok')
}

contextBridge.exposeInMainWorld('onepad', api)
