import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
// Imported explicitly rather than relied on as a global: the ESLint config
// scopes this directory to browser globals, where `process` is undefined.
import process from 'node:process'

import { describe, expect, it } from 'vitest'

/**
 * The reduced-motion foundation, asserted against the stylesheet itself.
 *
 * jsdom does not evaluate `@media (prefers-reduced-motion)`, so a rendering
 * test cannot prove this: it would pass whether or not the rule existed. The
 * meaningful claims are about what the rule contains and — more importantly —
 * what it deliberately leaves alone, and those are properties of the source.
 */
// Resolved from the Vitest working directory (the frontend package root)
// rather than `import.meta.url`, which is not a file: URL under jsdom.
const read = (relative) => readFileSync(resolve(process.cwd(), relative), 'utf8')

const css = read('src/index.css')

function reducedMotionBlock() {
  const start = css.indexOf('@media (prefers-reduced-motion: reduce)')
  expect(start, 'a prefers-reduced-motion block must exist').toBeGreaterThan(-1)
  // Walk braces from the block's opening one so the extracted text is exactly
  // the media query, not everything that follows it in the file.
  const open = css.indexOf('{', start)
  let depth = 0
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1
    if (css[i] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(start, i + 1)
    }
  }
  throw new Error('unbalanced braces in the reduced-motion block')
}

describe('reduced-motion foundation', () => {
  it('exists and applies to elements and their pseudo-elements', () => {
    const block = reducedMotionBlock()

    expect(block).toMatch(/\*::before/)
    expect(block).toMatch(/\*::after/)
  })

  it('removes animation and transition duration', () => {
    const block = reducedMotionBlock()

    expect(block).toMatch(/animation-duration:\s*0\.01ms\s*!important/)
    expect(block).toMatch(/transition-duration:\s*0\.01ms\s*!important/)
    expect(block).toMatch(/animation-iteration-count:\s*1\s*!important/)
  })

  it('leaves scrolling and focus behaviour alone', () => {
    const block = reducedMotionBlock()

    // A blanket reset that also forces `scroll-behavior: auto !important` or
    // zeroes out `caret-color`/outline is the usual way this rule breaks
    // scroll containers and focus restoration. It must touch neither.
    expect(block).not.toMatch(/scroll-behavior/)
    expect(block).not.toMatch(/outline/)
    expect(block).not.toMatch(/caret-color/)
    expect(block).not.toMatch(/display\s*:/)
    expect(block).not.toMatch(/visibility\s*:/)
  })

  it('keeps the spinner opting out at the component level too', () => {
    // `LoadingState` owns the only looping animation in the app and disables
    // it directly, so the indicator stops rather than merely spinning at an
    // imperceptible duration.
    const loading = read('src/components/LoadingState.jsx')
    expect(loading).toMatch(/motion-reduce:animate-none/)
  })
})

describe('motion is limited to state feedback', () => {
  it('declares a single control-transition duration in the token set', () => {
    expect(css).toMatch(/--motion-control:\s*\d+ms/)
    const [, ms] = css.match(/--motion-control:\s*(\d+)ms/)
    expect(Number(ms)).toBeGreaterThanOrEqual(120)
    expect(Number(ms)).toBeLessThanOrEqual(180)
  })
})
