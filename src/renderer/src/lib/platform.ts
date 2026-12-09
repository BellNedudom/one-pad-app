export const isMac = window.onepad?.platform === 'darwin'
export const isWin = window.onepad?.platform === 'win32'

/** "⌘S" on macOS, "Ctrl+S" elsewhere. */
export const shortcut = (key: string, shift = false) =>
  isMac ? `${shift ? '⇧' : ''}⌘${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`

/** The platform's main modifier: Cmd on macOS, Ctrl elsewhere. */
export const modKey = (e: KeyboardEvent | React.KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey)
