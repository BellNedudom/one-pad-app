// Draws the small tray / menu bar icons in resources/.
// Run with: npx electron scripts/render-tray.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

// Windows: a blue tile with a white note. Simple shapes only, it is 16 pixels wide.
const color = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 16 16">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4FA3FF"/><stop offset="1" stop-color="#3F5BFA"/></linearGradient></defs>
  <rect x="0.5" y="0.5" width="15" height="15" rx="4" fill="url(#g)"/>
  <rect x="4" y="3" width="8" height="10" rx="1.6" fill="#fff"/>
  <rect x="5.5" y="5" width="5" height="1.2" rx="0.6" fill="#1F6FFF"/>
  <rect x="5.5" y="7.4" width="5" height="1.2" rx="0.6" fill="#9db8f3"/>
  <rect x="5.5" y="9.8" width="3" height="1.2" rx="0.6" fill="#9db8f3"/>
</svg>`
// macOS: black and transparent; the system colours it to match the menu bar.
const template = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 16 16" fill="none" stroke="#000" stroke-width="1.3" stroke-linecap="round">
  <rect x="3" y="1.8" width="10" height="12.4" rx="2.4"/><path d="M5.6 5.2h4.8M5.6 8h4.8M5.6 10.8h2.4"/>
</svg>`

app.on('window-all-closed', () => {}) // keep going after the first picture
app.whenReady().then(async () => {
  const out = path.join(__dirname, '../resources')
  fs.mkdirSync(out, { recursive: true })
  for (const [name, svg] of [['tray', color], ['tray-template', template]]) {
    const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`))
    await new Promise((r) => setTimeout(r, 800))
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 })
    for (const size of [16, 32]) {
      fs.writeFileSync(path.join(out, `${name}-${size}.png`), img.resize({ width: size, height: size, quality: 'best' }).toPNG())
    }
    win.destroy()
  }
  app.quit()
})
