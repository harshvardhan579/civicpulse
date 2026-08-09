import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Tailwind v4 is wired through its Vite plugin; there is no tailwind.config.js
// and no PostCSS pipeline. Design tokens live in `src/index.css` under `@theme`.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    // Bind-mounted sources on macOS do not reliably deliver filesystem events
    // into the Linux container, so polling is enabled only when Compose asks.
    watch:
      process.env.VITE_USE_POLLING === 'true'
        ? { usePolling: true, interval: 400 }
        : undefined,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
    restoreMocks: true,
  },
})
