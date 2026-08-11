import { defineConfig, devices } from '@playwright/test'

/**
 * Public-demo end-to-end suite.
 *
 * Runs against the **production containers** started by
 * docker-compose.prod-test.yml — a real Vite build served by Caddy, a real
 * production backend with PUBLIC_DEMO_MODE=true and both providers fake, and
 * an isolated throwaway PostgreSQL database. The normal development stack and
 * its database are never touched.
 *
 * Deliberately separate from playwright.config.js: demo mode is real
 * configuration, not something a test may fake in component state, so the only
 * honest way to exercise it is against a stack actually running that way.
 */
export default defineConfig({
  testDir: './e2e-public-demo',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  reporter: [['list']],
  timeout: 45_000,
  use: {
    baseURL: process.env.PUBLIC_DEMO_FRONTEND_URL || 'http://localhost:8098',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
