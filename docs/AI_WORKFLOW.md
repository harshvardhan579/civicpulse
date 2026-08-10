# AI Message Studio workflow

Phase 2 turns a stored fictional campaign brief and its synthetic audience
segments into structured message variants, critiques every variant, applies at
most one bounded revision pass, and persists the whole trace for later human
review.

Everything here is synthetic — see [Scope and safety](../CLAUDE.md#scope-and-safety).
No output is ever sent, published, or represented as real campaign material.

## The four stages

```
resolve context ──► generate ──► critique ──► [at most one] revise ──► finalize
   (database)       (provider)   (provider)        (provider)         (persist)
```

The workflow is **acyclic and bounded**. `MAX_REVISION_PASSES = 1` is a module
constant in `app/ai/workflow.py`, and that module contains no loop over
revision passes — the bound is structural, not a counter that could drift.

### Provider-call budget

A complete run makes **at most three provider calls**, regardless of how many
variants it produces:

| Call | Stage | Covers |
| ---- | ----- | ------ |
| 1 | `generate_batch` | every segment × every variant index, in one request |
| 2 | `critique_batch` | every generated variant, in one request |
| 3 | `revise_batch` | only the variants flagged for revision, in one request |

Call 3 is skipped entirely when nothing needs revision, so a clean run costs
two calls.

**Stage invocations equal HTTP requests.** The live provider is constructed
with `max_retries=0`, so the SDK never silently turns one logical stage into
several billed requests. Three stages therefore mean at most three actual
OpenAI HTTP requests, and the application-level retry endpoint is the only
retry mechanism in this MVP.

`provider_call_count` is incremented **before** each invocation, not after
success, because a stage that raises still consumed an attempt. Expected
counts, each pinned by a test:

| Path | Count | Run status |
| ---- | ----- | ---------- |
| Generation fails | 1 | `failed` |
| Critique fails | 2 | `partial` |
| Revision fails | 3 | `partial` |
| Clean, no revision needed | 2 | `succeeded` |
| Successful revision | 3 | `succeeded` |

A failed stage records **no** token or latency figures — absent, never zeroed,
because a fabricated 0 is indistinguishable from a measured one.

Per-variant calls were rejected deliberately: six variants would have meant up
to thirteen requests for the same information.

### Size limits

| Limit | Value | Setting |
| ----- | ----- | ------- |
| Segments per run | 3 | `LLM_MAX_SEGMENTS_PER_RUN` |
| Variants per segment | 2 | `LLM_MAX_VARIANTS_PER_SEGMENT` |
| Total variants per run | 6 | derived (segments × variants) |

## Snapshot vs. projection — two different things

Two terms that are easy to conflate, and the correction pass separated them
explicitly:

| Term | What it is | Contains UUIDs? |
| ---- | ---------- | --------------- |
| `input_snapshot` (`InputSnapshotV1`) | The persisted **provenance envelope**: model-visible values *plus* internal campaign and segment ids, so a stored run maps back to real rows. | **Yes** |
| `build_context_block(snapshot)` | The **model-visible projection** of that envelope — the text actually sent to the provider. | **No** |

The projection strips every id. A UUID in the prompt would invite the model to
echo one back, which is exactly the identity path this design forbids. A test
asserts no campaign or segment id string appears in the rendered block.

## Temporary references: the model never sees a UUID

The model is given **temporary, deterministic references** — `segment_1`,
`segment_2`, `variant_1_1`, `variant_1_2` — and may echo only those. Database
UUIDs are never sent to the provider and never accepted back from it.

After every provider stage the application validates that the returned
reference set is **exactly** the requested set:

- unknown references → rejected
- duplicate references → rejected
- missing references → rejected
- wrong cardinality → rejected

A set-level check alone is **not sufficient**, and the correction pass fixed
that. `resolve_variant_reference` is now the single path from provider output
to a database identity, and it additionally requires each variant's
`segment_ref` to *agree* with the segment position derived from its own
`variant_ref`:

1. derive the segment position from `variant_<position>_<index>`
2. require the position to be in range for this snapshot
3. require the claimed `segment_ref` to equal `segment_<position>`
4. take `segment_id` **and** `segment_name` from `snapshot.segments[position-1]`

Without step 3, a response pairing `variant_1_1` with `segment_2` passes a
set-level check while attaching one segment's message to another segment's
id — a message about the wrong audience, persisted and indistinguishable from
a correct one.

The model's `segment_ref` is therefore never trusted as an identity; it is only
ever cross-checked. Validation and mapping both run **inside** the provider
error boundary, so any failure is a controlled `invalid_output` run — terminal
`failed`, zero variants, `finished_at` set, one attempted provider call
recorded — never an unhandled exception and never a partial write.

## Versioned contracts

Every JSONB payload is validated on write by a frozen `*V1` Pydantic contract
and carries its own `schema_version` field, so it is self-describing on disk.

| Contract | Stored on | Column |
| -------- | --------- | ------ |
| `InputSnapshotV1` | `message_runs` | `input_snapshot` |
| `ProviderMetadataV1` | `message_runs` | `provider_metadata` |
| `CritiqueResultV1` | `message_variants` | `critique` |
| `ClaimScanResultV1` | `message_variants` | `original_claim_scan`, `revised_claim_scan` |

On read, `app/ai/schema_registry.py` selects the parser by
`(kind, schema_version)`. Historical V1 JSON is never parsed with a future
model: an unregistered version raises `UnknownSchemaVersionError` rather than
silently coercing. When a V2 arrives, V1 stays registered and old runs keep
explaining themselves exactly as they did on the day they ran.

Every contract sets `extra="forbid"`.

### The registry is used on every read, and there is no default version

Both of these were corrected after external review.

**Reads actually dispatch.** `GET /message-runs/{id}` validates
`input_snapshot`, `provider_metadata`, each variant's `critique`, and both
claim scans through `parse_versioned`, and returns the **normalised dump of the
validated contract** rather than the raw JSONB dictionary. A response can
therefore never carry a field the contract does not define. Retry reads its
source snapshot the same way — never `InputSnapshotV1.model_validate` directly,
which would bypass dispatch entirely.

**A missing `schema_version` is an error, not a v1 payload.** There is no
implicit fallback: assuming v1 would silently accept rows written by a future
version that dropped the field, or by a bug that wrote a bare `{}`.

**A run is created with valid metadata already.** `provider_metadata` is a
complete `ProviderMetadataV1` with `provider_call_count = 0` and absent stage
usage from the moment the row exists — not `{}`. An unversioned placeholder
would make a freshly created run unreadable until it finished, and revision
0005 drops the `'{}'::jsonb` server default that could reintroduce one.

**Unreadable stored JSON fails closed.** Missing, unknown, malformed, or
extra-field payloads produce one fixed sanitized `500`. The raw payload, the
database detail, and the traceback all stay server-side; logs record the
payload *kind* and the exception *class* only. No write occurs, and a retry of
a corrupt run creates nothing.

`InputSnapshotV1` additionally requires its segment refs to be exactly
`segment_1..segment_N` **in order** with unique ids — the invariant the
positional identity mapping above depends on, enforced rather than assumed,
including when an old row is re-read.

## The input snapshot is the historical source of truth

`message_runs.input_snapshot` is the persisted **provenance envelope** — the
model-visible values *plus* the internal campaign and segment UUIDs — captured at
run creation: campaign id, title, issue area, jurisdiction, objective,
background, proposed action, key facts, guardrails, each selected segment's id,
name, perspective, priorities, concerns and information needs, plus the
channel, objective, user guidance, and the synthetic-data declaration.

This matters because campaigns and segments are editable. Without the snapshot,
editing a campaign next week would silently change the explanation of a run
from last week. Every later view of a run — and the claim scan below — reads
the snapshot, never the live rows.

## Grounding and the unsupported numeric/date claim scan

Two layers, and only the second is enforcement.

**Layer 1 — prompt separation.** The context sent to the model splits into
labelled regions: `STORED CAMPAIGN FACTS` (the only permissible basis for
factual claims), `SYNTHETIC AUDIENCE SEGMENT`, and `USER CREATIVE GUIDANCE`
(tone and emphasis only, explicitly not a source of facts).

**Layer 2 — deterministic scan.** `app/ai/claim_scan.py` extracts numeric and
date-like tokens from generated text and compares them against the stored
campaign-fact portion of the snapshot.

**What it detects in generated output:** **digit-based** numbers, percentages,
currency amounts, and year-like values, with light normalisation of common
equivalents (`1,200` ≈ `1200`, `50%` ≈ `50 percent`, `$1.5M` ≈ `1500000`).

**Word numbers are asymmetric, deliberately.** "three" is read from the stored
*facts*, so a fact saying "three crossings" supports generated "3 crossings".
Word numbers are **not** read from generated *output*. Ordinary prose is full
of them — "one community", "one clear goal", "one proposal" — and treating each
as a factual claim made the detector force revisions of entirely harmless
sentences. The cost is a documented false negative: "seven neighbourhoods" in
words is missed where "7 neighbourhoods" is caught.

**What it does not detect — stated plainly so the limitation is not
overclaimed:** unsupported *qualitative* claims, invented names, invented
organisations, invented endorsements, causal claims, spelled-out word numbers
in output, or hallucinations of any kind that do not contain a digit. **This is
not a general hallucination detector**, and nothing in the UI or the API may
describe it as one.

**How it drives the workflow:**

1. Original text is scanned. A flag forces the variant into the single
   revision batch **even when the critic asked for no revision** — the
   deterministic check outranks the model's judgment.
2. Revised text is scanned again, and stored separately in
   `revised_claim_scan`.
3. If the revision still carries a flag, the workflow **does not revise
   again**. The flag is preserved and surfaced for human review, and the output
   is never labelled safe or grounded.

Both scans are stored, so "what did the revision actually fix" is answerable
from the row.

## Critique contract

Seven dimensions, each a `DimensionJudgmentV1` with an ordinal `rating` and
free-text `reasoning`:

`grounding`, `clarity`, `specificity`, `segment_relevance`,
`tone_channel_fit`, `unsupported_claim_risk`, `safety_manipulation_risk`

**Ratings are `strong` | `adequate` | `weak` — deliberately ordinal, not
numeric.** A `7.3/10` invites treating a model's judgment as a measurement.
These are model judgments and the API and UI must present them as such. The
rubric:

| Rating | Meaning |
| ------ | ------- |
| `strong` | No material problem on this dimension. |
| `adequate` | Acceptable, but an identifiable weakness a reviewer might care about. |
| `weak` | A material problem that would justify revising the message. |

`requires_revision` is a boolean, and `revision_instructions` must be non-empty
exactly when it is true (enforced by a model validator).

## Run and variant states

**Run:** `running` → `succeeded` | `partial` | `failed`. There is no `pending`
state — a run is created already `running` inside the same transaction, so no
row ever sits in a state nothing can act on.

| Outcome | Status | Persisted |
| ------- | ------ | --------- |
| Generation fails | `failed` | Zero variants, `error_code`, `error_message`, `finished_at` |
| Generation OK, critique fails | `partial` | Generated variants (`generated`), generation metadata |
| Critique OK, revision batch fails | `partial` | Originals + critiques (`critiqued`), requested revisions unavailable |
| All required stages succeed | `succeeded` | Full trace |

**Variant workflow:** `generated` → `critiqued` → `revised`. There is
deliberately **no per-variant `failed` state** — a provider failure is
stage-wide, and it is recorded once on the run rather than smeared across every
variant.

Database CHECK constraints enforce state/column consistency, so an inconsistent
row cannot be written even by a bug:

| State | critique | revision_requested | revision_reason | revised_text | revised_claim_scan |
| ----- | -------- | ------------------ | --------------- | ------------ | ------------------ |
| `generated` | NULL | NULL | NULL | NULL | NULL |
| `critiqued` | present | present | present | NULL | NULL |
| `revised` | present | `true` | present | present | present |

`revision_reason` and `revised_claim_scan` were added to the constraint in
revision 0005. Left unconstrained, a `generated` row could carry a revision
reason it never had, and a `revised` row could omit the scan of the very text
it produced.

**Review:** `pending` → `approved` | `rejected`, and either may return to the
other. A human **edit** is orthogonal: it writes `human_edited_text` and
`edited_at`, preserves `original_text` and `revised_text` untouched, and
**resets `review_status` to `pending` and clears `reviewed_at`** — an edited
message has not been approved yet, and saying otherwise would misrepresent a
human decision.

Final text is **derived, never stored**:
`human_edited_text ?? revised_text ?? original_text`.

## Transaction boundary

No database transaction is ever open across a provider call.

1. **Txn 1** — validate, resolve campaign and segments, build and validate the
   snapshot, insert the run as `running`, `record_event(message_run.created)`,
   **commit**.
2. **No transaction.** Run the workflow. It receives a resolved
   `InputSnapshotV1` and a provider, performs no ORM work, and never accepts a
   `Session`.
3. **Validate** every structured payload.
4. **Txn 2** — persist variants, provider metadata, terminal state, and
   `record_event(message_run.completed | .failed)`, **commit**.

A test asserts `not session.in_transaction()` at every provider invocation, so
this is verified rather than asserted.

## Failures, staleness, and retry

`error_code` is a closed internal vocabulary; `error_message` is a fixed
sentence **authored by CivicPulse**, never provider text:

`provider_unconfigured` · `provider_timeout` · `provider_error` ·
`invalid_output` · `interrupted`

**GET endpoints never write.** A run left `running` by a killed process is not
mutated on read; the API computes and returns `is_stale = true` once
`started_at` is older than `LLM_RUN_STALE_MINUTES`.

**Retry is allowed for** `failed`, `partial`, and stale `running` runs. It
creates a **new** run with `retry_of_run_id` set, and never mutates a terminal
source run. Retrying a *stale running* run first marks that source run `failed`
with `error_code = interrupted` and emits its single `message_run.failed`
event, atomically, in the same write transaction that creates the new run.

### Retry reuses the original snapshot

A retry uses the source run's **frozen envelope exactly**. It does not rebuild
the title, background, key facts, guardrails, segment names, perspectives,
priorities, concerns, information needs, guidance, channel, or objective from
current rows. Rebuilding from live data meant an edit between attempts silently
changed what was being "retried" — the new run would claim to retry the old one
while sending different content. The new run's `input_snapshot` equals the
source's, the prompt renders from it, and the run's own channel/objective/
guidance columns are taken from the snapshot so they cannot disagree with it.

Before retrying, the service verifies the campaign still exists, the snapshot's
`campaign_id` matches the run's, and every snapshotted segment id still exists
under that campaign. If a segment was deleted or moved, retry returns `409`
with fixed safe text — the snapshot preserves the *content*, but variants still
have to attach to real segment rows, and silently dropping one would be worse
than refusing.

### One direct retry child: a chain, not siblings

A run may have **at most one** direct retry child, enforced structurally by a
unique index on `retry_of_run_id` (PostgreSQL does not compare NULLs, so
non-retry runs are unaffected). Retrying a failed retry extends a chain. A
second retry of the same source returns `409`, and a uniqueness race is
translated to the same `409`, so concurrency produces one consistent message
rather than two competing attempts nobody can order.

The source row is locked `SELECT ... FOR UPDATE` for the write transaction that
checks eligibility and creates the replacement, so a stale source receives
exactly one `interrupted` transition and one failure event. The lock is
released by the commit that precedes any provider call — no lock or transaction
is ever held during model execution.

`UNIQUE (run_id, audience_segment_id, variant_index)` makes duplicate variants
structurally impossible even if a retry races.

There is **no run DELETE endpoint** — the point of the feature is an
inspectable AI and human trace, and a delete button is the fastest way to lose
one. Campaign deletion still cascades, consistent with Phase 1.

## Secret and log safety

Never persisted, returned, or logged: raw provider exception strings, API keys,
authorization headers, raw request bodies, hidden chain-of-thought, raw
reasoning content, provider stack traces, or raw `AIMessage` objects.

Logs may contain only the CivicPulse error code, the exception **class name**,
an internal correlation id, and a safe stage name. Provider exceptions are
caught and re-raised as CivicPulse errors at the adapter boundary; the original
is never passed to `logger.exception` or interpolated into a message.

A test embeds a fake secret in an upstream exception and asserts it appears in
none of the response, the database, or the logs.

## Providers

One `MessageProvider` Protocol, three batched operations, two implementations
returning identical contracts.

| `LLM_PROVIDER` | Behaviour |
| -------------- | --------- |
| `disabled` | **Default.** `/message-studio/config` reports `configured=false`; run creation returns `503` before any row is written. |
| `fake` | Deterministic demo provider. Config reports it as such so the UI can say so. No network call. |
| `openai` | Live. Requires `OPENAI_API_KEY` and `LLM_MODEL`; neither is ever hardcoded at a call site. |

The default is `disabled`, not `fake`: a fresh clone should not appear to have
working AI. `fake` must be selected deliberately.

**Fake provider** derives output from a SHA-256 digest of trusted request
references — never Python's `hash()`, which is salted per process and would
make tests non-reproducible across runs. It produces visibly segment-specific
text and deliberately seeds one clean variant, one the critic flags, and one
carrying an unsupported number so the claim scan has something real to catch.
Forced-failure and malformed-output behaviour is injectable **only** through
its constructor from test fixtures — never through a request field or a public
environment variable.

**Live provider** uses `ChatOpenAI(..., max_retries=0)` with
`.with_structured_output(Model, include_raw=True)`, so the adapter receives the
parsed object, any parsing error, and the raw message's usage metadata
separately.

It uses the default **function-calling** method, not OpenAI's strict
`json_schema` mode, because the V1 contracts use `pattern` and
length-constrained strings that strict mode does not support. **No claim of
strict `json_schema` mode is made anywhere.** The guarantee is Pydantic
validation plus reference validation.

The live path was smoke-tested once on 2026-08-09 against `gpt-4o-mini`: one
run, two provider calls, a contract-satisfying generation and a full
seven-dimension critique, with the trace persisting correctly. See
[DEMO.md](DEMO.md#live-provider-smoke-test--2026-08-09). That is a single small
validation, not broad production validation. Usage is normalised
into `ProviderMetadataV1` with per-stage and aggregate figures; **every token
field is optional and absence is stored as absent, never as zero** — a zero
would read as a measurement.

## Activity

Six event types, deliberately coarse:

`message_run.created` · `message_run.completed` · `message_run.failed` ·
`message_variant.approved` · `message_variant.rejected` ·
`message_variant.edited`

A successful run emits **exactly two** run-level rows regardless of how many
variants or provider calls it involved. `message_run.completed` covers both
`succeeded` and `partial`, describing the partial outcome safely. There is no
per-provider-call activity and no event for a no-op review.

**Message text never appears in an activity description** — neither generated
nor human-edited. The feed is a log of what happened, not a copy of the
content.

`app.services.activity.record_event` remains the sole insertion point.
