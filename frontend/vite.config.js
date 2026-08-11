import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Tailwind v4 is wired through its Vite plugin; there is no tailwind.config.js
// and no PostCSS pipeline. Design tokens live in `src/index.css` under `@theme`.
/**
 * Fail a production build that was not told where the API lives.
 *
 * Vite inlines VITE_* at build time, so a bundle built without this value can
 * never acquire it later — it would deploy green and then fail for every
 * visitor. Failing here puts the error in the build log, which is where a
 * deployment problem should surface.
 */
export function requireApiBaseUrlForProductionBuilds() {
  return {
    name: 'civicpulse-require-api-base-url',
    apply: 'build',
    configResolved(config) {
      if (config.mode !== 'production') return
      if (config.env?.VITE_API_BASE_URL?.trim()) return
      throw new Error(
        'VITE_API_BASE_URL is required for a production build.\n' +
          'Set it to the deployed API origin, e.g. ' +
          'VITE_API_BASE_URL=https://api.example.com npm run build',
      )
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), requireApiBaseUrlForProductionBuilds()],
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
