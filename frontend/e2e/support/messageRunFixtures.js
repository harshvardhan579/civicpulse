import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '../../..')

/**
 * Create one retry-eligible `partial` run in the development database.
 *
 * **Why a fixture is needed at all.** A run only becomes retryable by being
 * `failed`, `partial`, or a stale `running` run, and a healthy fake provider
 * produces none of those. The fake's failure switches live in its constructor
 * and are deliberately unreachable from a request field or an environment
 * variable, so no deployment — and no HTTP client — can ask for a failure.
 * There is therefore no pure-API path to a retryable parent.
 *
 * **What this does instead.** It runs `support/make_partial_run.py` inside the
 * backend container, which calls the *production* service
 * `message_runs.create_run` with `FakeMessageProvider(fail_stage="critique")`
 * — the same construction `backend/tests/test_message_runs_api.py` uses. The
 * row is produced by the real workflow through the real persistence path. No
 * production code is modified, no production fixture endpoint is added, and no
 * SQL is written by hand.
 *
 * **Isolation and cleanup.** The run is attached to the caller's own `P6B-`
 * campaign, so deleting that campaign removes the run, its variants and any
 * retry children through the real cascade. It cannot reach the public-demo
 * stack, which is a separate compose project with its own database.
 *
 * The retry itself is *not* faked: it goes through the real UI, the real retry
 * endpoint and the healthy provider from the factory.
 *
 * @param {string} campaignTitle exact title of an existing synthetic campaign
 * @returns {{id: string, status: string, variantCount: number}}
 */
export function createPartialRun(campaignTitle) {
  const script = readFileSync(resolve(HERE, 'make_partial_run.py'))
  const stdout = execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'backend', 'python', '-', campaignTitle],
    { cwd: REPO_ROOT, input: script, encoding: 'utf8' },
  )
  const [id, status, count] = stdout.trim().split(/\s+/)
  if (!id || status !== 'partial') {
    throw new Error(`expected a partial run, got: ${stdout.trim()}`)
  }
  return { id, status, variantCount: Number(count) }
}
