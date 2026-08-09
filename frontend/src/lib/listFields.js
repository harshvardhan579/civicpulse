/**
 * Helpers bridging the `{id, value}` row shape `DynamicListField` operates on
 * and the plain string arrays the API sends and expects. Row ids only need
 * to be stable within one mounted list, so a module-level counter shared
 * across every field on the page is sufficient — it never has to match
 * `DynamicListField`'s own internal counter for newly-added rows.
 */

let counter = 0
function nextId() {
  counter += 1
  return `field-${counter}`
}

/** Seed `{id, value}` rows from an initial string array (e.g. loaded from the API). */
export function toRows(values) {
  return (values ?? []).map((value) => ({ id: nextId(), value }))
}

/** Collapse `{id, value}` rows back to the trimmed, non-empty string array the API wants. */
export function fromRows(rows) {
  return rows.map((row) => row.value.trim()).filter(Boolean)
}
