import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'node_modules']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      // eslint-plugin-react-hooks v7 keeps its flat-config variants under
      // `configs.flat`; the top-level entries are still eslintrc-shaped.
      reactHooks.configs.flat['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
  {
    // These run in Node, not the browser: build/lint config, and Playwright
    // (its config plus the E2E specs, which read process.env for the target
    // URL and use Node's test-runner-provided fixtures).
    files: [
      'vite.config.js',
      'eslint.config.js',
      'playwright.config.js',
      'playwright.public-demo.config.js',
      'e2e/**/*.js',
      'e2e-public-demo/**/*.js',
    ],
    languageOptions: { globals: globals.node },
  },
])
