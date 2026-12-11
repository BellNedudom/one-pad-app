// Bridge between the UI and the main process. The UI can only do what is listed here.

import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type { MenuCommand, Note, OnePadApi, Settings, UpdateStatus } from '../shared/types'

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
  lockStatus: () => ipcRenderer.invoke('lock:status'),
  lockNote: (id, options) => ipcRenderer.invoke('lock:set', id, options),
  unlockNote: (id, way) => ipcRenderer.invoke('lock:open', id, way),
  relockNote: (id) => ipcRenderer.invoke('lock:close', id),
  changeCode: (id, kind, code, hint) => ipcRenderer.invoke('lock:change-code', id, kind, code, hint),
  updateLock: (id, patch) => ipcRenderer.invoke('lock:update', id, patch),
  removeLock: (id) => ipcRenderer.invoke('lock:remove', id),
  lockFolder: (id, options) => ipcRenderer.invoke('folder:lock', id, options),
  unlockFolder: (id, way) => ipcRenderer.invoke('folder:open', id, way),
  relockFolder: (id) => ipcRenderer.invoke('folder:close', id),
  changeFolderCode: (id, kind, code, hint) => ipcRenderer.invoke('folder:change-code', id, kind, code, hint),
  updateFolderLock: (id, patch) => ipcRenderer.invoke('folder:update', id, patch),
  removeFolderLock: (id) => ipcRenderer.invoke('folder:remove-lock', id),
  newRecoveryKey: () => ipcRenderer.invoke('lock:new-recovery'),
  copyText: (text) => ipcRenderer.invoke('app:copy', text),
  saveRecoveryFile: (text) => ipcRenderer.invoke('lock:save-recovery', text),
  onRelockRequested: (cb) => listen<void>('lock:relock', () => cb()),
  exportNotes: (ids, format) => ipcRenderer.invoke('files:export', ids, format),
  backup: () => ipcRenderer.invoke('files:backup'),
  importBackup: () => ipcRenderer.invoke('files:import'),
  importBackupData: (bytes) => ipcRenderer.invoke('files:import-data', bytes),
  quickShortcutWorks: () => ipcRenderer.invoke('quick:shortcut-works'),
  closeQuick: () => ipcRenderer.send('quick:close'),
  openInMain: (id) => ipcRenderer.send('quick:open-in-main', id),
  onQuickCloseRequested: (cb) => 
    listen<void>('quick:close-requested', () => {
      ipcRenderer.send('quick:close-ack')
      cb()
    }),
  takePendingNote: () => ipcRenderer.invoke('app:pending-note'),
  onOpenNote: (cb) => listen<string>('notes:open', cb),
  onNoteChanged: (cb) => listen<Note>('notes:changed', cb),
  onNoteRemoved: (cb) => listen<string>('notes:removed', cb),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  onUpdateStatus: (cb) => listen<UpdateStatus>('update:status', cb),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openReleases: () => ipcRenderer.invoke('update:page'),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  saveLibrary: (library) => ipcRenderer.invoke('library:save', library),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  onSettingsChanged: (cb) => listen<Settings>('settings:changed', cb),
  onCloseRequested: (cb) => listen<void>('app:close-requested', () => cb()),
  onMenuCommand: (cb) => listen<MenuCommand>('menu:command', cb),
  closeAck: () => ipcRenderer.send('app:close-ack'),
  closeOk: () => ipcRenderer.send('app:close-ok'),
  closeCancel: () => ipcRenderer.send('app:close-cancel')
}

contextBridge.exposeInMainWorld('onepad', api)
