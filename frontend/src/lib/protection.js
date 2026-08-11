/**
 * Read-only status for a campaign and everything beneath it.
 *
 * The backend is authoritative — every mutation it refuses returns a 403
 * whether or not the UI asked. These helpers exist so a control can *explain*
 * itself instead of failing on click, which is a usability concern, not a
 * security one.
 */

export const SHOWCASE_READONLY_TITLE = 'Showcase · read-only'

export const SHOWCASE_READONLY_EXPLANATION =
  'This is the showcase campaign, kept read-only so the demo always looks the same. ' +
  'Create your own campaign to import, generate, and review.'

/** True when this campaign (or the campaign owning this record) cannot be changed. */
export function isReadOnly(record) {
  return record?.protection === 'showcase'
}
