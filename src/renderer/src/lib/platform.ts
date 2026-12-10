export const isMac = window.onepad?.platform === 'darwin'
export const isWin = window.onepad?.platform === 'win32'

/** "⌘S" on macOS, "Ctrl+S" elsewhere. */
export const shortcut = (key: string, shift = false) =>
  isMac ? `${shift ? '⇧' : ''}⌘${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`

/** "CommandOrControl+Shift+Space" → "Ctrl+Shift+Space" or "⇧⌘Space". */
export const acceleratorLabel = (a: string) =>
  isMac
    ? a.replace('CommandOrControl', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replace(/\+/g, '')
    : a.replace('CommandOrControl', 'Ctrl')

/** The platform's main modifier: Cmd on macOS, Ctrl elsewhere. */
export const modKey = (e: KeyboardEvent | React.KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey)
