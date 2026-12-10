// Main process: creates the window, owns the files on disk, and answers the UI.

import { app, BrowserWindow, ipcMain, Menu, nativeTheme, screen, shell } from 'electron'
import type { MenuItemConstructorOptions, Rectangle, BrowserWindowConstructorOptions } from 'electron'
import { join } from 'path'
import os from 'os'
import { Store, mergeSettings, sanitizeNote } from './storage'
import { DEFAULT_SETTINGS } from '../shared/types'
import type { AppInfo, MenuCommand, SaveOptions, Settings, WindowState } from '../shared/types'

const isMac = process.platform === 'darwin'
const isWin = process.platform === 'win32'
const isDev = !app.isPackaged
const TITLEBAR_HEIGHT = 52

let mainWindow: BrowserWindow | null = null
let store: Store
let settings: Settings = { ...DEFAULT_SETTINGS }
let allowClose = false
let quitting = false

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
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false, // the spellchecker may download dictionaries; OnePad stays fully offline
      v8CacheOptions: 'bypassHeatCheck', // cache compiled code right away: faster start next time
      backgroundThrottling: true
    }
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
  win.on('closed', () => {
    mainWindow = null
    allowClose = false
    if (quitting) app.quit()
  })

  // Security: the window never navigates away or opens other windows.
  win.webContents.on('will-navigate', (e, url) => {
    if (!(isDev && process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))) {
      e.preventDefault()
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (isDev) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
    })
  }

  if (isDev && process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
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

function registerIpc(): void {
  ipcMain.handle('app:info', (): AppInfo => ({
    platform: process.platform,
    glass,
    dataDir: store.root,
    version: app.getVersion()
  }))
  ipcMain.handle('notes:list', () => store.listNotes())
  ipcMain.handle('notes:save', (_e, note: unknown, options: unknown) =>
    store.saveNote(sanitizeNote(note), { snapshot: (options as SaveOptions | undefined)?.snapshot === true })
  )
  ipcMain.handle('notes:meta', (_e, id: unknown, patch: unknown) => store.updateMeta(String(id), patch))
  ipcMain.handle('notes:versions', (_e, id: unknown) => store.listVersions(String(id)))
  ipcMain.handle('notes:delete', (_e, id: unknown) => store.deleteNote(String(id)))
  ipcMain.handle('library:get', () => store.loadLibrary())
  ipcMain.handle('library:save', (_e, library: unknown) => store.saveLibrary(library))
  ipcMain.handle('settings:get', () => settings)
  ipcMain.handle('settings:update', async (_e, patch: unknown) => {
    const { window: _ignored, ...rest } = (patch ?? {}) as Partial<Settings>
    settings = mergeSettings(settings, rest)
    applySettings()
    await store.saveSettings(settings)
    mainWindow?.webContents.send('settings:changed', settings)
    return settings
  })
  ipcMain.handle('app:open-data-folder', () => shell.openPath(store.root).then(() => undefined))
  ipcMain.on('app:close-ok', () => {
    allowClose = true
    mainWindow?.close()
  })
}

// ---------- app lifecycle ----------

// ONEPAD_DATA_DIR lets tests use a throw-away folder instead of your real notes.
// It also gets its own profile, so a test copy can run beside your normal OnePad.
const testDataDir = process.env.ONEPAD_DATA_DIR
if (testDataDir) app.setPath('userData', join(testDataDir, 'profile'))

// Turn off browser features a notes app never uses, to save memory and CPU.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService,SpareRendererForSitePerProcess,Translate')
app.commandLine.appendSwitch('disable-background-networking')

if (!app.requestSingleInstanceLock()) {
  app.quit() // OnePad is already open: the running copy comes to the front instead
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    store = new Store(testDataDir || join(app.getPath('userData'), 'data'))
    await store.init()
    settings = await store.loadSettings()
    nativeTheme.themeSource = settings.theme
    nativeTheme.on('updated', refreshWindowColors)
    registerIpc()
    buildMenu()
    createWindow()

    app.on('activate', () => {
      if (!mainWindow) createWindow()
    })
  })

  app.on('before-quit', () => {
    quitting = true
  })

  app.on('window-all-closed', () => {
    if (!isMac || quitting) app.quit()
  })
}
