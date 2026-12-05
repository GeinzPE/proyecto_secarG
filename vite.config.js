import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Cada build lleva un número de versión distinto. El botón "Actualizar"
// lo compara con /version.json para saber si hay un deploy nuevo.
const VERSION = String(Date.now())

const archivoVersion = () => ({
  name: 'archivo-version',
  apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'version.json',
      source: JSON.stringify({ version: VERSION }),
    })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), archivoVersion()],
  define: {
    __APP_VERSION__: JSON.stringify(VERSION),
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
})
