import { readFileSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

import { describe, expect, it } from 'vitest'

/**
 * The focus indicator's contract, asserted against the stylesheet.
 *
 * jsdom does not compute outlines or run transitions, so a rendering test
 * cannot prove any of this — it would pass whether or not the rules existed.
 * The claims that matter are about how the ring is *declared*, and the reason
 * they matter is a defect that a rendering test would also have missed:
 * Tailwind's `transition-colors` includes `outline-color`, so declaring the
 * colour only under `:focus-visible` made the ring animate in from the focused
 * element's own text colour. Measured stepping through a nav link, it read
 * rgb(71 85 102) at 0ms and only reached the intended rgb(33 75 115) after
 * ~150ms — during fast keyboard navigation it never arrived at all.
 */
const read = (relative) => readFileSync(resolve(process.cwd(), relative), 'utf8')
const css = read('src/index.css')

function block(selector) {
  const start = css.indexOf(selector)
  expect(start, `${selector} must exist`).toBeGreaterThan(-1)
  const open = css.indexOf('{', start)
  return css.slice(open, css.indexOf('}', open) + 1)
}

describe('focus ring colour does not depend on the focused element', () => {
  it('declares outline-color up front rather than only on :focus-visible', () => {
    // The universal declaration is what stops the value from *changing* when
    // focus lands, which is what stops it from being transitioned.
    const universal = css.match(/\*,\s*\n\s*::before,\s*\n\s*::after\s*\{[^}]*\}/)
    expect(universal, 'a universal outline-color declaration must exist').not.toBeNull()
    expect(universal[0]).toMatch(/outline-color:\s*var\(--color-accent\)/)
  })

  it('does not re-declare the colour inside :focus-visible', () => {
    // Re-declaring it there would reintroduce the change-on-focus, and with
    // it the fade from currentColor.
    expect(block(':focus-visible {')).not.toMatch(/outline-color/)
  })

  it('still sets a visible width, style and offset on focus', () => {
    const rule = block(':focus-visible {')
    expect(rule).toMatch(/outline-width:\s*2px/)
    expect(rule).toMatch(/outline-style:\s*solid/)
    expect(rule).toMatch(/outline-offset:\s*2px/)
  })

  it('never suppresses outlines globally', () => {
    expect(css).not.toMatch(/outline:\s*(none|0)\s*(!important)?\s*;/)
    expect(css).not.toMatch(/outline-style:\s*none/)
  })
})

describe('filled actions cannot bypass their focus treatment', () => {
  // Discovered, not listed. The previous version of this test named twelve
  // files, which protected exactly those twelve: a filled button added to a
  // thirteenth file would have shipped with a 1.00:1 focus ring and nothing
  // would have failed.
  function sourceFiles(dir = 'src', found = []) {
    for (const entry of readdirSync(resolve(process.cwd(), dir), { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) sourceFiles(path, found)
      else if (/\.jsx?$/.test(entry.name) && !path.includes(join('src', 'test'))) found.push(path)
    }
    return found
  }

  it('finds frontend source files to check', () => {
    expect(sourceFiles().length).toBeGreaterThan(30)
  })

  it('defines the fill and its focus separator in the same class', () => {
    // Inseparable by construction: a caller cannot take the background
    // without also taking the :focus-visible rule that makes it usable.
    expect(css).toMatch(/\.action-filled\s*\{[^}]*background-color:\s*var\(--color-accent\)/)
    expect(css).toMatch(
      /\.action-filled:focus-visible,\s*\n?\s*\.action-destructive:focus-visible\s*\{[^}]*box-shadow:\s*0 0 0 2px var\(--color-elevated\)/,
    )
    expect(css).toMatch(/\.action-destructive\s*\{[^}]*background-color:\s*var\(--color-caution\)/)
  })

  it('has no source file applying a filled background directly', () => {
    const offenders = []
    for (const file of sourceFiles()) {
      const source = read(file)
      // A raw `bg-accent px-…` / `bg-caution px-…` is the shape of a filled
      // action styled without the centralized class.
      if (/\bbg-(accent|caution) px-/.test(source)) offenders.push(file)
    }
    expect(offenders, 'these files style a filled action without .action-filled').toEqual([])
  })

  it('has no source file still carrying the retired opt-in class', () => {
    const offenders = sourceFiles().filter((file) => read(file).includes('focus-on-fill'))
    expect(offenders).toEqual([])
  })

  it('keeps every filled action a real button or link', () => {
    // The class is presentation only; it must never have become a component
    // that changes what the element is.
    for (const file of sourceFiles()) {
      const source = read(file)
      for (const match of source.matchAll(/action-(filled|destructive)/g)) {
        const before = source.slice(Math.max(0, match.index - 400), match.index)
        expect(
          /<(button|Link|a)\b/.test(before),
          `${file}: action-${match[1]} applied to something that is not a button or link`,
        ).toBe(true)
      }
    }
  })
})

describe('touch targets', () => {
  it('gives the mobile menu trigger and the dialog close at least 44px', () => {
    // size-11 is 2.75rem = 44px. The glyphs inside stay at 18px; only the hit
    // area grew.
    expect(read('src/components/MobileNav.jsx')).toMatch(/size-11[^"]*place-items-center/)
    expect(read('src/components/Dialog.jsx')).toMatch(/grid size-11 shrink-0 place-items-center/)
  })

  it('keeps the close control accessible name and its place in the header', () => {
    const dialog = read('src/components/Dialog.jsx')
    expect(dialog).toMatch(/aria-label="Close dialog"/)
    // The body is still preferred for initial focus, so growing the button
    // cannot have moved focus onto it.
    expect(dialog).toMatch(/bodyRef\.current\?\.querySelector\(FOCUSABLE_SELECTOR\)/)
  })
})
