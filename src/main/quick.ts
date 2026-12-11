// Quick note: a small window that opens from anywhere with a global shortcut,
// plus the icon in the system tray (menu bar on macOS).

import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, screen, Tray } from 'electron'
import tray16 from '../../resources/tray-16.png?inline'
import tray32 from '../../resources/tray-32.png?inline'
import template16 from '../../resources/tray-template-16.png?inline'
import template32 from '../../resources/tray-template-32.png?inline'
import type { Settings } from '../shared/types'

const isMac = process.platform === 'darwin'

interface Deps {
  settings: () => Settings
  webPreferences: () => Electron.WebPreferences
  loadUi: (win: BrowserWindow, hash: string) => void
  keepInside: (win: BrowserWindow) => void
  showMain: (noteId?: string) => void
  glass: boolean
  background: () => string
  isQuitting: () => boolean
}

const TEXT = {
  th: {
    open: 'เปิด OnePad',
    quick: 'โน้ตด่วน',
    quit: 'ออกจาก OnePad',
    noticeTitle: 'OnePad ยังทำงานอยู่ตรงนี้',
    notice: 'เพื่อให้เรียกโน้ตด่วนได้ทุกที่ คลิกขวาที่ไอคอนนี้เพื่อออก หรือปิดได้ในตั้งค่า'
  },
  en: {
    open: 'Open OnePad',
    quick: 'Quick note',
    quit: 'Quit OnePad',
    noticeTitle: 'OnePad is still running here',
    notice: 'So you can open a quick note from anywhere. Right-click this icon to quit, or change it in Settings.'
  }
}

function trayImage(): Electron.NativeImage {
  const image = nativeImage.createEmpty()
  image.addRepresentation({ scaleFactor: 1, dataURL: isMac ? template16 : tray16 })
  image.addRepresentation({ scaleFactor: 2, dataURL: isMac ? template32 : tray32 })
  if (isMac) image.setTemplateImage(true)
  return image
}

export function setupQuickNote(deps: Deps) {
  let win: BrowserWindow | null = null
  let allowClose = false
  let ackTimer: NodeJS.Timeout | undefined
  let shortcut = ''
  let works = true

  function open(): void {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const width = 420
    const height = 320
    const w = new BrowserWindow({
      width,
      height,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + workArea.height * 0.18),
      minWidth: 300,
      minHeight: 200,
      show: false,
      frame: false,
      title: 'OnePad',
      alwaysOnTop: true,
      skipTaskbar: true,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: deps.glass ? '#00000000' : deps.background(),
      ...(isMac ? { vibrancy: 'popover' as const, visualEffectState: 'active' as const } : deps.glass ? { backgroundMaterial: 'acrylic' as const } : {}),
      webPreferences: deps.webPreferences()
    })
    win = w
    allowClose = false
    if (isMac) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    deps.keepInside(w)
    w.once('ready-to-show', () => {
      w.show()
      w.focus()
    })
    // Let the window save its text before it goes.
    w.on('close', (e) => {
      if (allowClose || w.webContents.isDestroyed() || w.webContents.isCrashed()) return
      e.preventDefault()
      w.webContents.send('quick:close-requested')
      // Only for a window that does not answer at all. If saving fails it stays open with its text.
      clearTimeout(ackTimer)
      ackTimer = setTimeout(() => {
        if (!w.isDestroyed()) w.destroy()
      }, 2000)
    })
    w.on('closed', () => {
      win = null
      if (deps.isQuitting()) app.quit()
    })
    deps.loadUi(w, 'quick')
  }

  /** The shortcut opens the window, brings it forward, or closes it if it is already in front. */
  function toggle(): void {
    if (!win) open()
    else if (win.isFocused()) win.close()
    else {
      win.show()
      win.focus()
    }
  }

  ipcMain.on('quick:close-ack', () => clearTimeout(ackTimer))
  ipcMain.on('quick:close', () => {
    allowClose = true
    win?.close()
  })
  ipcMain.on('quick:open-in-main', (_e, id: unknown) => {
    deps.showMain(String(id))
    allowClose = true
    win?.close()
  })
  ipcMain.handle('quick:shortcut-works', () => works)

  /** Only there while OnePad may keep running without a window. */
  let tray: Tray | null = null
  function showTray(show: boolean): void {
    if (!show) {
      tray?.destroy()
      tray = null
    } else if (!tray) {
      tray = new Tray(trayImage())
      tray.setToolTip('OnePad')
      tray.on('click', () => {
        if (!isMac) deps.showMain()
      })
    }
  }

  function apply(settings: Settings): void {
    if (settings.quickShortcut !== shortcut) {
      if (shortcut) globalShortcut.unregister(shortcut)
      shortcut = settings.quickShortcut
      works = !shortcut || globalShortcut.register(shortcut, toggle)
    }
    const t = TEXT[settings.language]
    showTray(settings.keepInTray)
    tray?.setContextMenu(
      Menu.buildFromTemplate([
        { label: t.open, click: () => deps.showMain() },
        { label: t.quick, accelerator: shortcut || undefined, registerAccelerator: false, click: () => (win ? win.show() : open()) },
        { type: 'separator' },
        { label: t.quit, click: () => app.quit() }
      ])
    )
  }

  app.on('will-quit', () => globalShortcut.unregisterAll())

  return {
    apply,
    toggle,
    /** Lets the window save and close. Resolves when it is gone. */
    closeWindow: () =>
      new Promise<void>((resolve) => {
        if (!win) return resolve()
        win.once('closed', () => resolve())
        win.close()
      }),
    /** Shown once, the first time the window is closed while OnePad keeps running. */
    explainTray() {
      const t = TEXT[deps.settings().language]
      if (process.platform === 'win32') tray?.displayBalloon({ title: t.noticeTitle, content: t.notice, iconType: 'info', noSound: true })
    }
  }
}
