import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// Minify everything so the installed app stays small and loads fast.
export default defineConfig({
  main: { build: { minify: true } },
  preload: { build: { minify: true } },
  renderer: {
    plugins: [react()],
    build: { minify: true, cssMinify: true, reportCompressedSize: false }
  }
})
