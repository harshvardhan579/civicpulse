import { defineConfig, devices } from '@playwright/test'

/**
 * Runs against the CivicPulse frontend and API as already started by
 * `docker compose up -d` — there is no `webServer` entry here, deliberately.
 * Phase 1 E2E coverage exercises the real Docker stack, not a separately
 * spawned dev server.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 30_000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
