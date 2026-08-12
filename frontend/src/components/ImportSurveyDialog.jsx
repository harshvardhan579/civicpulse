import { useState } from 'react'
import { ShieldCheck, Upload } from 'lucide-react'

import Dialog from './Dialog'
import { api } from '../lib/api'
import { formatBytes } from '../lib/survey'

/**
 * CSV import.
 *
 * Client-side checks exist only to fail obviously-wrong input instantly (wrong
 * extension, oversized file). They are a courtesy, not a gate: the backend
 * revalidates everything and its answer is the one that counts. A second full
 * CSV parser in the browser would be two implementations of one contract, and
 * the browser's would be the one that drifted.
 *
 * The file's contents are never read here, never logged, and never put in
 * storage — the File object goes straight into a FormData and out to the API.
 *
 * @param {{open: boolean, onClose: () => void, campaign: object|null,
 *   config: object|null, onImported: (result: object) => void}} props
 */
export default function ImportSurveyDialog({ open, onClose, campaign, config, onImported }) {
  const [name, setName] = useState('')
  const [file, setFile] = useState(null)
  const [error, setError] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const maxBytes = config?.max_file_bytes ?? 1048576
  const maxResponses = config?.max_responses ?? 200
  const maxChars = config?.max_response_chars ?? 2000

  function reset() {
    setName('')
    setFile(null)
    setError(null)
    setIsSubmitting(false)
  }

  function handleClose() {
    if (isSubmitting) return
    reset()
    onClose()
  }

  function handleFileChange(event) {
    const selected = event.target.files?.[0] ?? null
    setError(null)
    if (!selected) {
      setFile(null)
      return
    }
    if (!selected.name.toLowerCase().endsWith('.csv')) {
      setFile(null)
      setError('Choose a .csv file.')
      return
    }
    if (selected.size > maxBytes) {
      setFile(null)
      setError(`That file is larger than the ${formatBytes(maxBytes)} limit.`)
      return
    }
    setFile(selected)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (isSubmitting) return

    if (!name.trim()) {
      setError('Give the dataset a name.')
      return
    }
    if (!file) {
      setError('Choose a CSV file to import.')
      return
    }

    setIsSubmitting(true)
    setError(null)
    try {
      const result = await api.importSurveyDataset(campaign.id, { name: name.trim(), file })
      reset()
      onImported(result)
    } catch (caught) {
      // The backend's validation messages describe structure only — a header,
      // a row number, a limit — so they are safe to show verbatim. The name
      // and campaign are kept so a fixed file can be retried immediately.
      setError(caught?.message ?? 'That file could not be imported.')
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Import survey responses"
      description={
        campaign ? `Synthetic responses for ${campaign.title}.` : 'Select a campaign first.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="survey-import-name" className="text-sm font-medium text-ink">
            Dataset name <span className="text-caution">*</span>
          </label>
          <input
            id="survey-import-name"
            type="text"
            required
            value={name}
            maxLength={140}
            onChange={(event) => setName(event.target.value)}
            placeholder="Spring pulse check"
            className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-accent"
          />
        </div>

        <div>
          <label htmlFor="survey-import-file" className="text-sm font-medium text-ink">
            CSV file <span className="text-caution">*</span>
          </label>
          <input
            id="survey-import-file"
            type="file"
            accept=".csv,text/csv"
            required
            onChange={handleFileChange}
            aria-describedby="survey-import-constraints"
            className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink file:mr-3 file:rounded file:border-0 file:bg-surface-muted file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-ink-soft focus:border-accent"
          />
          {file ? (
            <p className="mt-1.5 text-xs text-ink-muted">
              Selected: {file.name} ({formatBytes(file.size)})
            </p>
          ) : null}
        </div>

        <div
          id="survey-import-constraints"
          className="rounded-md border border-line bg-surface-muted p-3 text-xs leading-relaxed text-ink-soft"
        >
          <p className="font-medium text-ink">File requirements</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            <li>
              A <code className="font-mono">response</code> column is required; a{' '}
              <code className="font-mono">segment</code> column is optional.
            </li>
            <li>1 to {maxResponses} non-empty responses, up to {maxChars} characters each.</li>
            <li>UTF-8, {formatBytes(maxBytes)} maximum.</li>
            <li>
              Import is all-or-nothing — one invalid row rejects the whole file, so a dataset&rsquo;s
              count always means what it says.
            </li>
          </ul>
        </div>

        <p className="flex items-start gap-2 rounded-md border border-accent/20 bg-accent-soft p-3 text-xs leading-relaxed text-ink-soft">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          <span>
            <strong className="font-medium text-ink">Synthetic data only.</strong> Responses are
            stored against the dataset and against nobody — there is no respondent identity of any
            kind. Importing does not start analysis; you run that as a separate step.
          </span>
        </p>

        {error ? (
          <p role="alert" className="rounded-md border border-caution/25 bg-caution-soft px-3 py-2 text-sm leading-relaxed text-caution">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="rounded-md border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting || !campaign}
            className="inline-flex items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Upload size={14} aria-hidden="true" />
            {isSubmitting ? 'Importing…' : 'Import responses'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
