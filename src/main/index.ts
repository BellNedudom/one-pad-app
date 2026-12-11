// Main process: creates the window, owns the files on disk, and answers the UI.

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, powerMonitor, screen, shell } from 'electron'
import type { MenuItemConstructorOptions, Rectangle, BrowserWindowConstructorOptions } from 'electron'
import { join } from 'path'
import { promises as fs } from 'fs'
import os from 'os'
import { deviceAuth, protectKey, unprotectKey, verifyUser } from './device'
import { exportNotes, readBackup, writeBackup } from './files'
import { setupQuickNote } from './quick'
import { Store, mergeSettings, sanitizeNote } from './storage'
import { setupUpdates } from './updates'
import { DEFAULT_SETTINGS } from '../shared/types'
import type { AppInfo, FolderLock, LockOptions, LockStatus, MenuCommand, Note, NoteLock, SaveOptions, Settings, UnlockFailure, UnlockWay, WindowState } from '../shared/types'

const isMac = process.platform === 'darwin'
const isWin = process.platform === 'win32'
const isDev = !app.isPackaged
const TITLEBAR_HEIGHT = 52

let mainWindow: BrowserWindow | null = null
let store: Store
let settings: Settings = { ...DEFAULT_SETTINGS }
let allowClose = false
let quitting = false
/** True once everything the windows need is set up. */
let ready = false
/** OnePad was opened a second time while it was still starting. */
let openedAgain = false
/** The notes, read while the window is still being made. Used once, for a faster start. */
let firstList: Promise<Note[]> | null = null
let loginItem: boolean | null = null
/** Set while the main window is starting because a note should be shown in it. */
let pendingNote: string | null = null
let quick: ReturnType<typeof setupQuickNote>

/** Blurred see-through window background: macOS always, Windows 11 22H2 and later. */
function supportsGlass(): boolean {
  if (isMac) return true
  if (isWin) return Number(os.release().split('.')[2] ?? 0) >= 22621
  return false
}
const glass = supportsGlass()

const dark = () => nativeTheme.shouldUseDarkColors
const solidBackground = () => (dark() ? '#1c1c1e' : '#f2f2f7')
const overlayStyle = () => ({
  color: '#00000000',
  symbolColor: dark() ? '#f5f5f7' : '#1d1d1f',
  height: TITLEBAR_HEIGHT
})

// ---------- window position & size ----------

function overlapArea(a: Rectangle, b: Rectangle): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

function initialBounds(): Partial<Rectangle> {
  const w = settings.window
  if (!w) return { width: 1040, height: 720 }
  const rect = { x: w.x, y: w.y, width: Math.max(420, w.width), height: Math.max(480, w.height) }
  // Only reuse the old position if it is still on a connected screen.
  const onScreen = screen.getAllDisplays().some((d) => overlapArea(d.workArea, rect) > 120 * 120)
  return onScreen ? rect : { width: rect.width, height: rect.height }
}

function captureWindowState(): WindowState | undefined {
  if (!mainWindow || mainWindow.isDestroyed()) return undefined
  const b = mainWindow.getNormalBounds()
  return { x: b.x, y: b.y, width: b.width, height: b.height, maximized: mainWindow.isMaximized() }
}

let boundsTimer: NodeJS.Timeout | undefined
function scheduleBoundsSave(): void {
  clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    const state = captureWindowState()
    if (!state) return
    settings.window = state
    store.saveSettings(settings).catch((e) => console.error('Saving window state failed', e))
  }, 500)
}

// ---------- settings ----------

function applySettings(): void {
  nativeTheme.themeSource = settings.theme
  quick.apply(settings)
  // Only the installed app may start with the computer, never a development or test copy.
  if (app.isPackaged && !testDataDir && process.platform !== 'linux' && loginItem !== settings.launchAtLogin) {
    loginItem = settings.launchAtLogin
    app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, args: ['--hidden'] })
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(settings.alwaysOnTop, isMac ? 'floating' : 'normal')
    refreshWindowColors()
  }
}

function refreshWindowColors(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (!isMac) mainWindow.setTitleBarOverlay(overlayStyle())
  if (!glass) mainWindow.setBackgroundColor(solidBackground())
}

// ---------- window ----------

/** Loads the UI into a window; `hash` picks the screen ('' = main, 'quick' = quick note). */
function loadUi(win: BrowserWindow, hash = ''): void {
  if (isDev && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + (hash && '#' + hash))
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

/** Security and speed settings every OnePad window uses. */
const webPreferences = (): Electron.WebPreferences => ({
  preload: join(__dirname, '../preload/index.js'),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  spellcheck: false, // the spellchecker may download dictionaries
  v8CacheOptions: 'bypassHeatCheck', // cache compiled code right away: faster start next time
  backgroundThrottling: true
})

/** Security: a window never navigates away or opens other windows. */
function keepInside(win: BrowserWindow): void {
  win.webContents.on('will-navigate', (e, url) => {
    if (!(isDev && process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))) e.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
}

/** Brings the main window to the front, creating it if needed, and optionally opens a note. */
function showMain(noteId?: string): void {
  if (!mainWindow) {
    pendingNote = noteId ?? null
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  if (noteId) mainWindow.webContents.send('notes:open', noteId)
}

function createWindow(): void {
  const bounds = initialBounds()
  const options: BrowserWindowConstructorOptions = {
    ...bounds,
    minWidth: 420,
    minHeight: 480,
    show: false,
    title: 'OnePad',
    backgroundColor: glass ? '#00000000' : solidBackground(),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: webPreferences()
  }
  if (isMac) {
    Object.assign(options, {
      vibrancy: 'under-window',
      visualEffectState: 'active',
      trafficLightPosition: { x: 18, y: 18 }
    })
  } else {
    options.titleBarOverlay = overlayStyle()
    if (glass) options.backgroundMaterial = 'acrylic'
  }

  const win = new BrowserWindow(options)
  mainWindow = win
  if (settings.window?.maximized) win.maximize()

  win.once('ready-to-show', () => win.show())
  win.on('resize', scheduleBoundsSave)
  win.on('move', scheduleBoundsSave)

  // Closing: ask the UI first so it can save, delete an empty note, or warn about unsaved changes.
  let ackTimer: NodeJS.Timeout | undefined
  win.on('close', (event) => {
    const state = captureWindowState()
    if (state) settings.window = state
    if (allowClose || win.webContents.isDestroyed() || win.webContents.isCrashed()) {
      try {
        store.saveSettingsSync(settings)
      } catch (e) {
        console.error(e)
      }
      return
    }
    event.preventDefault()
    win.webContents.send('app:close-requested')
    // If the UI does not answer at all (frozen), close anyway rather than trapping the user.
    clearTimeout(ackTimer)
    ackTimer = setTimeout(() => {
      allowClose = true
      win.close()
    }, 2000)
  })
  ipcMain.removeAllListeners('app:close-ack')
  ipcMain.on('app:close-ack', () => clearTimeout(ackTimer))
  win.webContents.on('render-process-gone', () => void store.relockAll())
  win.on('closed', () => {
    void store.relockAll()
    mainWindow = null
    allowClose = false
    if (quitting) app.quit()
    else if (settings.keepInTray && !settings.trayNoticeShown) {
      settings.trayNoticeShown = true
      store.saveSettings(settings).catch((e) => console.error(e))
      quick.explainTray()
    }
  })

  keepInside(win)
  if (isDev) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
    })
  }

  loadUi(win)
}

function buildMenu(): void {
  if (!isMac) {
    Menu.setApplicationMenu(null) // Windows/Linux: shortcuts are handled inside the app
    return
  }
  const send = (cmd: MenuCommand) => () => mainWindow?.webContents.send('menu:command', cmd)
  // Shortcuts the app handles itself are shown in the menu but not registered,
  // so the key press reaches the page instead of being swallowed by the menu.
  const own = (label: string, accelerator: string, cmd: MenuCommand): MenuItemConstructorOptions => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: send(cmd)
  })
  const template: MenuItemConstructorOptions[] = [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        own('Settings…', 'Cmd+,', 'settings'),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [own('New Note', 'Cmd+N', 'new'), own('Save', 'Cmd+S', 'save'), { type: 'separator' }, { role: 'close' }]
    },
    {
      label: 'Edit',
      submenu: [
        own('Undo', 'Cmd+Z', 'undo'),
        own('Redo', 'Shift+Cmd+Z', 'redo'),
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'selectAll' },
        { type: 'separator' },
        own('Find', 'Cmd+F', 'find')
      ]
    },
    {
      label: 'View',
      submenu: [
        ...(isDev ? ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]) : []),
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---------- IPC ----------

/** Keeps the main window and the quick note window showing the same thing. */
function tellOthers(sender: Electron.WebContents, channel: string, value: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) if (win.webContents !== sender) win.webContents.send(channel, value)
}

function registerUpdateIpc(): void {
  const updates = setupUpdates({
    auto: () => settings.autoUpdate,
    send: (status) => mainWindow?.webContents.send('update:status', status),
    beforeInstall: async () => {
      await quick.closeWindow()
      allowClose = true // the UI has saved and closed the open note already
      quitting = true
    },
    installFailed: () => {
      allowClose = false // still here: closing must save again
      quitting = false
    }
  })
  ipcMain.handle('update:status', () => updates.status())
  ipcMain.handle('update:check', () => updates.check())
  ipcMain.handle('update:download', () => updates.download())
  ipcMain.handle('update:install', () => updates.install())
  ipcMain.handle('update:page', () => updates.openReleases())
}

function registerFileIpc(): void {
  const th = () => settings.language === 'th'
  ipcMain.handle('files:export', async (_e, ids: unknown, format: unknown) => {
    if (!mainWindow || !Array.isArray(ids)) return null
    const { filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: th() ? 'เลือกโฟลเดอร์ที่จะเก็บไฟล์' : 'Choose a folder for the files',
      buttonLabel: th() ? 'Export ที่นี่' : 'Export here',
      defaultPath: app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (!filePaths[0]) return null
    const count = await exportNotes(store, ids.map(String), format === 'md' ? 'md' : 'txt', filePaths[0], th() ? 'โน้ต' : 'Note')
    void shell.openPath(filePaths[0])
    return { count, folder: filePaths[0] }
  })
  const filters = [{ name: 'OnePad', extensions: ['onepad'] }]
  ipcMain.handle('files:backup', async () => {
    if (!mainWindow) return null
    const day = new Date().toLocaleDateString('sv-SE') // 2026-12-31
    const { filePath } = await dialog.showSaveDialog(mainWindow, { defaultPath: join(app.getPath('documents'), `OnePad ${day}.onepad`), filters })
    return filePath ? { count: await writeBackup(store, filePath) } : null
  })
  ipcMain.handle('files:import', async () => {
    if (!mainWindow) return null
    const { filePaths } = await dialog.showOpenDialog(mainWindow, { filters, properties: ['openFile'] })
    return filePaths[0] ? store.restore(await readBackup(filePaths[0])) : null
  })
  ipcMain.handle('files:import-data', async (_e, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('Not a OnePad backup')
    return store.restore(await readBackup(Buffer.from(bytes)))
  })
}

function registerIpc(): void {
  ipcMain.handle('app:info', (): AppInfo => ({
    platform: process.platform,
    glass,
    dataDir: store.root,
    version: app.getVersion()
  }))
  ipcMain.handle('notes:list', () => {
    const list = firstList ?? store.listNotes()
    firstList = null
    return list
  })
  ipcMain.handle('notes:save', async (e, note: unknown, options: unknown) => {
    // The overview only has a blanked-out copy of a locked note. Never let that replace the real text.
    const lock = (note as Note | undefined)?.lock
    if (lock && !lock.open) throw new Error('Note is locked')
    const saved = await store.saveNote(sanitizeNote(note), { snapshot: (options as SaveOptions | undefined)?.snapshot === true })
    tellOthers(e.sender, 'notes:changed', saved)
    return saved
  })
  ipcMain.handle('notes:meta', (_e, id: unknown, patch: unknown) => store.updateMeta(String(id), patch))
  ipcMain.handle('notes:versions', (_e, id: unknown) => store.listVersions(String(id)))
  ipcMain.handle('notes:delete', async (e, id: unknown) => {
    await store.deleteNote(String(id))
    tellOthers(e.sender, 'notes:removed', String(id))
  })
  registerLockIpc()
  registerFileIpc()
  registerUpdateIpc()
  ipcMain.handle('app:pending-note', () => {
    const id = pendingNote
    pendingNote = null
    return id
  })
  ipcMain.handle('library:get', () => store.loadLibrary())
  ipcMain.handle('library:save', (_e, library: unknown) => store.saveLibrary(library))
  ipcMain.handle('settings:get', () => settings)
  ipcMain.handle('settings:update', async (_e, patch: unknown) => {
    const { window: _ignored, ...rest } = (patch ?? {}) as Partial<Settings>
    settings = mergeSettings(settings, rest)
    applySettings()
    await store.saveSettings(settings)
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('settings:changed', settings)
    return settings
  })
  ipcMain.handle('app:open-data-folder', () => shell.openPath(store.root).then(() => undefined))
  ipcMain.on('app:close-cancel', () => {
    quitting = false // the user chose to stay
  })
  ipcMain.on('app:close-ok', () => {
    allowClose = true
    mainWindow?.close()
  })
}

function registerLockIpc(): void {
  ipcMain.handle('lock:status', async (): Promise<LockStatus> => ({ device: await deviceAuth(), hasRecoveryKey: store.hasRecoveryKey }))
  const cleanOptions = (o: LockOptions): LockOptions => ({
    kind: o.kind === 'password' ? 'password' : 'pin',
    code: String(o.code),
    hint: String(o.hint ?? ''),
    device: o.device === true,
    recovery: o.recovery === true,
    showTitle: o.showTitle === true
  })
  /** Opens a note or folder. Using this computer's protection always asks the operating system first. */
  const openWith = async <T>(id: string, raw: unknown, open: (way: UnlockWay) => Promise<T>): Promise<T | UnlockFailure> => {
    const way = (raw ?? {}) as { code?: unknown; recovery?: unknown }
    if (typeof way.code === 'string') return open({ code: way.code })
    if (typeof way.recovery === 'string') return open({ recovery: way.recovery.slice(0, 200) })
    if (!(await store.canUseDeviceKey(id))) return { ok: false, reason: 'unavailable' }
    const message = settings.language === 'th' ? 'ยืนยันว่าเป็นคุณ เพื่อเปิดสิ่งที่ล็อกไว้ใน OnePad' : 'Confirm it is you to open what you locked in OnePad'
    const result = await verifyUser(mainWindow, message)
    mainWindow?.focus()
    return result === 'ok' ? open({ device: true }) : { ok: false, reason: result }
  }
  ipcMain.handle('lock:set', (_e, id: unknown, o: LockOptions) => store.lockNote(String(id), cleanOptions(o)))
  ipcMain.handle('lock:open', (_e, id: unknown, way: unknown) => openWith(String(id), way, (w) => store.unlockNote(String(id), w)))
  ipcMain.handle('folder:lock', (_e, id: unknown, o: LockOptions) => store.lockFolder(String(id), cleanOptions(o)))
  ipcMain.handle('folder:open', (_e, id: unknown, way: unknown) => openWith(String(id), way, (w) => store.unlockFolder(String(id), w)))
  ipcMain.handle('folder:close', (_e, id: unknown) => store.relockFolder(String(id)))
  ipcMain.handle('folder:change-code', (_e, id: unknown, kind: unknown, code: unknown, hint: unknown) =>
    store.changeFolderCode(String(id), kind === 'password' ? 'password' : 'pin', String(code), String(hint ?? ''))
  )
  ipcMain.handle('folder:update', (_e, id: unknown, patch: Partial<FolderLock>) => store.updateFolderLock(String(id), patch ?? {}))
  ipcMain.handle('folder:remove-lock', (_e, id: unknown) => store.removeFolderLock(String(id)))
  ipcMain.handle('lock:close', (_e, id: unknown) => store.relock(String(id)))
  ipcMain.handle('lock:change-code', (_e, id: unknown, kind: unknown, code: unknown, hint: unknown) =>
    store.changeCode(String(id), kind === 'password' ? 'password' : 'pin', String(code), String(hint ?? ''))
  )
  ipcMain.handle('lock:update', (_e, id: unknown, patch: Partial<NoteLock>) => store.updateLock(String(id), patch ?? {}))
  ipcMain.handle('lock:remove', (_e, id: unknown) => store.removeLock(String(id)))
  ipcMain.handle('lock:new-recovery', () => store.newRecoveryKey())
  ipcMain.handle('app:copy', (_e, text: unknown) => clipboard.writeText(String(text)))
  ipcMain.handle('lock:save-recovery', async (_e, text: unknown) => {
    const options = { defaultPath: join(app.getPath('documents'), 'OnePad Recovery Key.txt'), filters: [{ name: 'Text', extensions: ['txt'] }] }
    const { filePath } = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (!filePath) return false
    await fs.writeFile(filePath, String(text).slice(0, 2000), 'utf8')
    return true
  })

  // Walking away from the computer locks the notes again, unless the user wants them open until OnePad is closed.
  // The UI saves and closes the open note first.
  const relock = () => settings.relockAfter > 0 && mainWindow?.webContents.send('lock:relock')
  powerMonitor.on('lock-screen', relock)
  powerMonitor.on('suspend', relock)
}

// ---------- app lifecycle ----------

// ONEPAD_DATA_DIR lets tests use a throw-away folder instead of your real notes.
// It also gets its own profile, so a test copy can run beside your normal OnePad.
const testDataDir = process.env.ONEPAD_DATA_DIR
if (isWin && app.getName() === 'OnePad') app.setAppUserModelId('com.bellnedudom.onepad')
if (testDataDir) app.setPath('userData', join(testDataDir, 'profile'))

// Turn off browser features a notes app never uses, to save memory and CPU.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService,SpareRendererForSitePerProcess,Translate')
app.commandLine.appendSwitch('disable-background-networking')
// Only the update check uses the network: no need for a separate process that does nothing else.
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2')

if (!app.requestSingleInstanceLock()) {
  app.quit() // OnePad is already open: the running copy comes to the front instead
} else {
  app.on('second-instance', () => {
    if (ready) showMain()
    else openedAgain = true
  })

  const start = async (): Promise<void> => {
    store = new Store(testDataDir || join(app.getPath('userData'), 'data'), {
      protect: protectKey,
      unprotect: unprotectKey,
      available: async () => (await deviceAuth()) !== null
    })
    await store.init()
    settings = await store.loadSettings()
    nativeTheme.themeSource = settings.theme
    nativeTheme.on('updated', refreshWindowColors)
    quick = setupQuickNote({ settings: () => settings, webPreferences, loadUi, keepInside, showMain, glass, background: solidBackground, isQuitting: () => quitting })
    registerIpc()
    buildMenu()
    applySettings()
    // Started together with the computer: stay in the tray until needed.
    const hidden = process.argv.includes('--hidden') || (isMac && app.getLoginItemSettings().wasOpenedAtLogin)
    if (openedAgain || !(hidden && settings.keepInTray)) {
      firstList = store.listNotes()
      firstList.catch(() => {}) // reported when the window asks for it
      createWindow()
    }
    ready = true
    app.on('activate', () => showMain())
  }
  app.whenReady().then(start).catch((err) => {
    // Without this, OnePad would keep running without a window and seem impossible to open.
    console.error(err)
    dialog.showErrorBox('OnePad', `เปิด OnePad ไม่สำเร็จ / OnePad could not start\n\n${err instanceof Error ? err.message : String(err)}`)
    app.exit(1)
  })

  app.on('before-quit', () => {
    quitting = true
  })

  // Closing quits right away, but never in the middle of writing a file.
  let waited = false
  app.on('will-quit', (event) => {
    if (waited || !store?.busy) return
    event.preventDefault()
    waited = true
    void Promise.race([store.idle(), new Promise((r) => setTimeout(r, 5000))]).then(() => app.quit())
  })

  app.on('window-all-closed', () => {
    if (quitting || !settings.keepInTray) app.quit()
  })
}
