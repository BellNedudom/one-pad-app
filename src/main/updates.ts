// Updating the app from the GitHub releases page.
//
// This is the only part of OnePad that uses the internet. It downloads a small text file
// that says which version is the newest and, after the user agrees, the changed parts of
// the installer. Nothing about the user or their notes is sent.

import { app, shell } from 'electron'
import type { AppUpdater } from 'electron-updater'
import type { UpdateStatus } from '../shared/types'

const RELEASES = 'https://github.com/BellNedudom/one-pad-app/releases/latest'
const FIRST_CHECK_MS = 20_000
const CHECK_EVERY_MS = 12 * 3_600_000

/** Without a paid Apple certificate macOS refuses automatic updates, so there we open the download page. */
const manual = process.platform === 'darwin'

export function setupUpdates(deps: { auto: () => boolean; send: (s: UpdateStatus) => void; beforeInstall: () => Promise<void>; installFailed: () => void }) {
  let status: UpdateStatus = { state: app.isPackaged ? 'idle' : 'unsupported' }
  let updater: Promise<AppUpdater> | null = null
  /** Set while a check was started by the app itself: problems (no internet) stay quiet then. */
  let quiet = false

  const set = (next: UpdateStatus) => {
    status = next
    deps.send(next)
  }
  const version = () => ('version' in status ? status.version : '')

  // Loaded only when needed, to keep starting the app fast.
  const load = () =>
    (updater ??= import('electron-updater').then((m) => {
      const u = ((m as unknown as { default?: typeof m }).default ?? m).autoUpdater
      u.logger = null
      u.autoDownload = false
      u.autoInstallOnAppQuit = true
      u.allowDowngrade = false
      // The library adds a random id to its requests by default. OnePad does not need one.
      u.requestHeaders = { 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' }
      u.on('update-available', (i) => set({ state: 'available', version: i.version, manual }))
      u.on('update-not-available', () => set({ state: 'none' }))
      u.on('download-progress', (p) => set({ state: 'downloading', version: version(), percent: Math.round(p.percent) }))
      u.on('update-downloaded', (i) => set({ state: 'ready', version: i.version }))
      return u
    }))

  async function check(byUser: boolean): Promise<void> {
    if (status.state === 'unsupported' || status.state === 'downloading' || status.state === 'ready' || status.state === 'checking') return
    const before = status
    quiet = !byUser
    if (byUser) set({ state: 'checking' })
    try {
      await (await load()).checkForUpdates()
    } catch (e) {
      console.error('Update check failed', e)
      set(quiet ? before : { state: 'error', during: 'check' })
    }
  }

  async function download(): Promise<void> {
    if (status.state !== 'available') return
    if (manual) return shell.openExternal(RELEASES)
    const { version } = status
    set({ state: 'downloading', version, percent: 0 })
    try {
      await (await load()).downloadUpdate()
    } catch (e) {
      console.error('Update download failed', e)
      set({ state: 'error', during: 'download' })
    }
  }

  /** The UI has saved and closed the open note before calling this. */
  async function install(): Promise<void> {
    if (status.state !== 'ready') return
    await deps.beforeInstall()
    // Silent, with the same settings as before, and start OnePad again afterwards.
    ;(await load()).quitAndInstall(true, true)
    // Still running after a while: the installer could not be started.
    setTimeout(() => {
      deps.installFailed()
      set({ state: 'error', during: 'download' })
    }, 15_000)
  }

  const auto = () => {
    if (deps.auto()) void check(false)
  }
  setTimeout(auto, FIRST_CHECK_MS)
  setInterval(auto, CHECK_EVERY_MS)

  return { status: () => status, check: () => check(true), download, install, openReleases: () => shell.openExternal(RELEASES) }
}
