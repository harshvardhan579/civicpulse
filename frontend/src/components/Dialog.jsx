import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Small, dependency-free accessible modal.
 *
 * Renders via a portal so it is never clipped by an ancestor's
 * `overflow-hidden`/`overflow-x-auto`. Handles the mechanics every dialog in
 * this app needs: role="dialog", Escape to close, backdrop click to close, a
 * basic focus trap, and returning focus to whatever triggered it on close.
 *
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   title: string,
 *   description?: string,
 *   children: import('react').ReactNode,
 *   widthClassName?: string,
 * }} props
 */
export default function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  widthClassName = 'max-w-lg',
}) {
  const dialogRef = useRef(null)
  const bodyRef = useRef(null)
  const triggerRef = useRef(null)

  // `onClose` is read from a ref, synced after each render, rather than being
  // an effect dependency. Every caller passes a fresh arrow function on every
  // render, so depending on it made the effect below tear down and set up
  // again after *each keystroke* in a dialog's own form — which re-ran the
  // initial-focus line and threw focus out of the field being typed into.
  // Same pattern, and the same reason, as `useApiResource`'s fetcher ref.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return undefined

    triggerRef.current = document.activeElement

    const dialogNode = dialogRef.current
    // Prefer the first control in the dialog *body*. The header's close button
    // precedes the body in DOM order, so taking the first focusable in the
    // whole dialog would open every form with focus on "Close" — where a
    // space bar dismisses the dialog instead of typing a space.
    const initial =
      bodyRef.current?.querySelector(FOCUSABLE_SELECTOR) ??
      dialogNode?.querySelector(FOCUSABLE_SELECTOR)
    initial?.focus()

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab' || !dialogNode) return

      const elements = Array.from(dialogNode.querySelectorAll(FOCUSABLE_SELECTOR))
      if (elements.length === 0) return
      const first = elements[0]
      const last = elements[elements.length - 1]

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
      // Returning focus after unmount would silently no-op on a detached
      // node, which is fine — most callers navigate away on close anyway.
      if (triggerRef.current instanceof HTMLElement) triggerRef.current.focus()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 pt-[10vh] sm:pt-[15vh]">
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        className="fixed inset-0 bg-ink/40"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        aria-describedby={description ? 'dialog-description' : undefined}
        className={`relative w-full ${widthClassName} rounded-md border border-line bg-elevated p-6 shadow-(--shadow-dialog)`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="dialog-title" className="text-lg font-semibold tracking-tight text-ink">
              {title}
            </h2>
            {description ? (
              <p id="dialog-description" className="mt-1 text-sm text-ink-soft">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid size-11 shrink-0 place-items-center rounded-sm text-ink-muted transition-colors duration-(--motion-control) hover:bg-surface-muted hover:text-ink"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div ref={bodyRef} className="mt-4">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}
