# Architecture decisions

Concise records of the choices that shape CivicPulse. Newest phase last.

## Phase 0 — foundation

### 1. Local-first monorepo

Frontend, backend, and orchestration live in one repository and run entirely on
a developer machine. One `docker compose up` starts everything; there is no
hosted dependency and nothing to provision before the project can be run or
reviewed. A monorepo also keeps the API contract and its consumer in the same
change set, which matters once message and survey endpoints arrive.

### 2. React + Vite rather than Next.js

CivicPulse is an authenticated-style internal workspace, not a content site. It
gains nothing from server-side rendering, file-system routing, or edge
deployment, and Next.js would add a server runtime to reason about alongside the
Python API. Vite gives a fast dev server and a plain static build, and keeps the
boundary sharp: React renders, FastAPI owns all logic and data.

### 3. FastAPI and PostgreSQL

The later phases are Python-shaped — AI orchestration, text analysis, sentiment
and semantic clustering — so the API belongs in Python. FastAPI supplies typed
request/response models via Pydantic and generates OpenAPI documentation for
free.

PostgreSQL is chosen over SQLite because survey work needs real relational
querying and JSON columns, and because the roadmap includes semantic search over
message and response text — `pgvector` extends the same database rather than
requiring a separate vector store.

### 4. Docker Compose for reproducible local development

Three services (`postgres`, `backend`, `frontend`) with pinned base images,
health checks, and dependency ordering, so a clean checkout reaches a working
stack with one command.

The database container is published on **host port 5433** while listening on
**5432** internally, so it coexists with a native PostgreSQL install on the
host. Containers address each other by service name (`postgres:5432`); only
host-side tools use 5433. Local credentials are documented throwaway defaults
and are not production secrets.

### 5. Separate liveness and readiness checks

`/health` reports that the process is up and deliberately touches nothing
external, so a database outage never causes the API container to be restarted.
`/ready` executes a `SELECT 1` and returns 503 when PostgreSQL is unreachable,
which is what a load balancer or orchestrator should act on. The failure
response carries a non-sensitive summary; details go to the server log only.

The probe is injected as a FastAPI dependency, which lets the test suite
substitute reachable and unreachable databases deterministically. Real
connectivity is verified by running the Compose stack, not by unit tests.

### 6. Infrastructure and AI features deferred

Phase 0 ships no database models, migrations, AI dependencies, prompts,
authentication, CI pipelines, or cloud infrastructure — and no dependencies for
them either. Each is introduced in the phase that needs it, so early choices are
made against real requirements instead of guesses. Notably, migrations
(Alembic) land with the first persisted model, and AI packages land with the
first generation feature.

## Phase 1 — campaign workspace and persistent domain foundation

### 1. Alembic migrations, applied on container startup, never `create_all`

The schema is defined once, as versioned, reviewable migrations under
`backend/alembic/versions/`, generated with `alembic revision --autogenerate`
against a live dev database and then hand-checked before being trusted.
`backend/entrypoint.sh` runs `alembic upgrade head` before Uvicorn starts, so
the container fails fast on a bad migration instead of serving traffic
against a schema the code doesn't match, and restarting an already-migrated
container is a no-op. `SQLAlchemy.metadata.create_all()` is never called —
that path can't be diffed, reviewed, or rolled back.

### 2. Postgres-native types over a lowest-common-denominator schema

`Campaign`, `AudienceSegment`, and `ActivityEvent` use native Postgres
`UUID`, `JSONB`, and `ENUM` types rather than generic strings, because the
domain genuinely needs them: `key_facts`/`guardrails`/`priorities`/etc. are
short ordered string lists with no query need beyond "read the whole list,"
which is exactly what `JSONB` is for; `status` and the event-type columns
are closed, small vocabularies, which a native enum enforces at the database
layer instead of only in application code. A functional unique index —
`(campaign_id, lower(name))` on `audience_segment` — enforces
case-insensitive segment-name uniqueness per campaign at the database level,
backed by an application-level pre-check so a violation surfaces as a clean
`409` rather than a raw constraint error.

### 3. `clock_timestamp()` instead of `now()` for every audit column

Discovered by a failing test, not by inspection: Postgres's `now()` is fixed
for the duration of a transaction, so multiple inserts sharing one
transaction (nested segment creation, the seed script, a test fixture)
received byte-identical `created_at`/`updated_at` values, which silently
broke "most-recently-updated-first" ordering. `clock_timestamp()` reads the
wall clock on every call and fixes this at the source. See
[docs/DOMAIN_MODEL.md](DOMAIN_MODEL.md#audit-columns-and-clock_timestamp) for
the full mechanism. The fix is itself a migration
(`0002_..._use_clock_timestamp_for_audit_columns`) — changing a
`server_default` is a schema change like any other, and Alembic's
autogenerate needed `compare_server_default=True` enabled in `env.py` before
it would even notice the difference.

### 4. Real PostgreSQL for backend tests, in a dedicated database

The original brief permitted SQLite for speed, but this schema leans on
Postgres-specific features — native `UUID`/`JSONB`/`ENUM` types and a
functional unique index — that SQLite can't faithfully emulate. Tests run
against real PostgreSQL instead, in a separate `<database>_test` database
created on first use, with each test wrapped in an outer transaction that is
always rolled back (`join_transaction_mode="create_savepoint"`, so
application code can still call `db.commit()` freely without ending the
outer transaction early). Using a dedicated database — not the same one the
dev server and seed script populate — was itself a fix: tests originally ran
against the shared dev database and saw leftover seeded rows in assertions
that expected an empty table.

### 5. Activity is an immutable, service-layer-only log

`ActivityEvent` has no write schema and no API method to create, edit, or
delete one directly. The sole insertion point in the codebase is
`app.services.activity.record_event`, called only after a mutation has
already succeeded — a failed or no-op request (validation error, a `PATCH`
whose values match what's already stored) never produces a misleading
event. `entity_id` is a plain UUID, not a foreign key, so an event stays
readable after the row it describes is gone; `campaign_id` *is* a real
foreign key with `ON DELETE SET NULL`, so a campaign's deletion event
survives the campaign itself.

### 6. Deterministic, idempotent seeding

`app.scripts.seed_demo` derives each seeded row's id with
`uuid.uuid5(NAMESPACE, slug)` rather than a random `uuid4`, so the same
logical campaign always gets the same id across runs. The seed checks for
existence by that id and skips rows that are already present — it never
updates or overwrites, so a demo campaign a reviewer has since edited by
hand is left alone on the next re-run rather than being silently reset.

### 7. An explicit, self-contained rollback around nested segment creation

`create_campaign` wraps its nested initial-segment creation loop in its own
`try/except: db.rollback(); raise`, rather than relying solely on FastAPI's
generator-dependency exception handling to roll back the session. A test
proved the gap: a bare (non-generator) `get_session` override — the natural
shape for a test double — bypasses that generator-throw-triggered rollback
entirely, which would have left a campaign row committed even though one of
its nested segments failed validation. The atomicity guarantee now holds
regardless of how the surrounding session dependency is wired.

### 8. Frontend: a single `useApiResource` hook for the fetch lifecycle

Every page in this phase needs the same loading/ready/error/refresh
lifecycle around one API call. `useApiResource(key, fetcher)` centralizes it
once instead of five near-identical copies, keyed by a caller-built string
(e.g. `` `campaigns:${q}:${offset}` ``) rather than a raw dependency array,
so a fetcher closing over several filter values only needs one thing
compared. Resetting to a "loading" state when `key` (or a manual `refresh`)
changes, and resetting pagination `offset` when a filter changes, are both
applied *during render* — comparing against the previous value in state —
rather than inside a `useEffect`, per current React guidance on adjusting
state when a value changes and the `eslint-plugin-react-hooks`
`set-state-in-effect`/`refs` rules this project lints against; the render-time
version also avoids an extra visible commit that the effect-based version
would cost.

### 9. Dialogs, not `window.confirm`/`window.alert`

Every destructive action (deleting a campaign, removing a segment) and every
create/edit form runs through a shared, portal-rendered `Dialog` primitive —
with a real focus trap, Escape-to-close, and a labeled `role="dialog"` —
instead of a native browser confirm. This is both an accessibility
requirement and a practical one: a native `confirm()` can't be styled,
can't show a field-level validation error, and can't be driven from an
automated test the way a real DOM dialog can.

### 10. Fixing the mobile navigation by sharing one source of truth

Phase 0's mobile nav rendered a horizontally-scrolling strip that visually
truncated to the first few items with no scroll affordance. The fix is
structural, not cosmetic: `NAV_ITEMS` now lives in one place
(`frontend/src/lib/navigation.js`), and both the desktop sidebar and a new
`MobileNav` drawer (built on the same `Dialog` primitive) render from it, so
every active route and every "planned" placeholder is always reachable on
every screen size, and the two surfaces can't drift apart the way two
independent item lists could.

### 11. AI, survey, and infrastructure features remain deferred

Phase 1 adds no AI/LLM dependency, no survey ingestion, no auth, and no
cloud/CI/queue infrastructure — the same discipline as Phase 0, now applied
to a phase that could plausibly have started blending in "just a little" of
the next phase's scope while the domain model was already open. It didn't:
`is_synthetic` is not a field on any write schema (attempting to set it
returns `422 extra_forbidden`, not a silently-ignored value), and
`AudienceSegment` has no field for demographics, party affiliation, or any
other sensitive trait.

## Phase 2A — AI Message Studio (backend)

### 1. LangChain, but not LangGraph

The workflow is `generate → critique → at most one revision → finalize`:
acyclic, with one conditional branch and a hard bound of one revision pass.
LangGraph earns its place where there are genuine cycles, multi-actor
coordination, or durable checkpointing. None are present here, and the run's
state already lives in PostgreSQL (`message_runs.status`,
`message_variants.workflow_status`) — which is more inspectable and more
durable than an in-memory graph state, because it survives a process restart.
Adding LangGraph would have meant a second, redundant representation of the
same state machine.

Only the modular packages are used — `langchain-core` for prompt templates and
the Runnable interface, `langchain-openai` for the one chat model. The
umbrella `langchain` distribution is not installed: nothing here needs agents,
tools, memory, or retrievers, and each would be a claim the code could not
back up.

### 2. At most three provider calls per run, always batched

Generation, critique, and revision each cover every relevant variant in one
request. Six variants would otherwise have meant up to thirteen round trips
for the same information. The revision call is skipped entirely when nothing
is flagged, so a clean run costs two calls.

### 3. The model never sees or supplies a UUID

It receives temporary references (`segment_1`, `variant_1_2`) and may echo
only those. After every stage the returned reference set must be *exactly* the
requested one — unknown, duplicated, missing, and miscounted references are
all rejected — and only then is a reference mapped back to a trusted id held
in application memory. A model that invents `segment_9`, or that returns a
real-looking UUID, cannot cause a write.

### 4. A versioned input snapshot is the historical source of truth

Campaigns and segments are editable, so a run that read live rows would let
next week's edit silently rewrite last week's explanation. `input_snapshot`
freezes the provenance envelope (model-visible values plus internal campaign
and segment UUIDs), validated by `InputSnapshotV1`, and
every later view — including the claim scan — reads it rather than the live
row.

### 5. `schema_version` dispatches on read, or it means nothing

`app/ai/schema_registry.py` selects a parser by `(kind, version)`. Without
dispatch, a future `V2` model with one added optional field would happily
parse a `V1` payload and report a default the run never produced. An
unregistered version raises rather than guessing.

### 6. The claim scan is deterministic, narrow, and outranks the critic

`app/ai/claim_scan.py` finds numbers, percentages, currency, and years present
in generated text but absent from the stored campaign facts, normalising
common equivalents (`1,200` ≈ `1200`, `three` ≈ `3`, `50%` ≈ `50 percent`).
A finding forces the variant into the single revision batch **even when the
critic reported no problem** — otherwise the grounding guarantee would only be
as good as the model's own judgment. Both the original and revised texts are
scanned and stored separately; a revision that still carries a flag keeps it
and is never revised again.

It is deliberately **not** a general hallucination detector: it cannot see
unsupported qualitative claims, invented names, or any fabrication without a
numeral. A test pins that limitation so it cannot be quietly overclaimed.

### 7. Ordinal critique ratings, not numeric scores

Each of the seven dimensions is `strong` / `adequate` / `weak` with a written
rubric. A `7.3/10` invites treating a model's judgment as a measurement; a
three-point ordinal with reasoning attached does not.

### 8. Transaction boundaries around the provider call

A short transaction creates the run as `running` and commits; the provider is
called with nothing open; a second short transaction persists variants,
metadata, terminal state, and one activity event. `app/ai/workflow.py` never
accepts a `Session`, which makes the guarantee structural rather than a
convention — and a test asserts no pending work and no open (savepoint)
transaction at every provider invocation.

### 9. Partial outcomes keep completed work

Generation failure yields `failed` with no variants. Critique failure yields
`partial` with the generated variants intact. Revision failure yields
`partial` with originals and critiques intact. Discarding real provider output
because a later stage failed would be both wasteful and misleading about what
was actually produced.

### 10. Reads never write; retry creates a new run

A run abandoned by a killed process is reported as `is_stale` on read, never
mutated by a GET. Retry is allowed for `failed`, `partial`, and stale
`running` runs, and always creates a *new* run linked by `retry_of_run_id` —
a terminal source is never modified. Retrying a stale run closes the source
out as `interrupted` in the same write transaction that creates its
replacement, so the two are never both running. `UNIQUE (run_id,
audience_segment_id, variant_index)` makes duplicate variants structurally
impossible even under a racing retry.

### 11. No run DELETE endpoint

The feature exists to preserve an inspectable AI-and-human trace, and a delete
button is the fastest way to lose one. Campaign deletion still cascades,
consistent with Phase 1.

### 12. `NULLS DISTINCT` on the variant uniqueness constraint

`NULLS NOT DISTINCT` was tried first and is actively wrong here: once a
campaign's segments are deleted, every `variant_index = 1` row collapses to
`(run, NULL, 1)` and the foreign key's `SET NULL` action fails, making segment
deletion impossible for any run spanning two or more segments. The constraint's
real job is preventing duplicate *writes*, and at write time the segment id is
always non-null. Found by a test, not by inspection.

### 13. `none_as_null=True` on nullable JSONB columns

SQLAlchemy's JSON default turns Python `None` into the JSON scalar `null`,
which is not SQL `NULL`. Without `none_as_null=True` the workflow-consistency
CHECK can never be satisfied for a `generated` row, and `critique IS NULL`
would be silently false everywhere. The CHECK constraint caught this on its
first run — which is the argument for having written it.

### 14. `disabled` is the default provider

Not `fake`. A fresh clone must not appear to have working AI; the deterministic
demo provider has to be selected deliberately. `/config` reports whether the
studio is usable and whether the active provider is the demo, and carries no
key, key prefix, or key length.

### 15. Failure text is authored by CivicPulse

Provider exceptions are mapped to a closed `error_code` vocabulary and a fixed
sentence we wrote. `_classify_upstream` inspects the exception *class name* and
never reads its message, because an upstream message can carry a key, a header,
or a request body. Logs record only the error code and the class name. A test
plants a fake secret inside an upstream exception and asserts it reaches
neither the response, the database, nor the logs.

### 16. Two activity events per run, whatever its size

A run making three provider calls and producing four variants emits
`message_run.created` and `message_run.completed` — nothing per call, nothing
per variant. Human decisions get one event each, because those are the
meaningful unit. Message text, generated or edited, never enters a description.

## Phase 2A correction pass — external audit findings

Defects an external review found after the first Phase 2A checkpoint.
Recorded as found and fixed rather than folded silently into the sections
above, because several of them are exactly the kind of near-miss that looks
correct on a first read.

### 17. A set-level reference check did not prove segment ownership

The workflow validated that generation returned exactly the requested
`variant_ref` set, then read `segment_ref` to decide which segment a variant
belonged to. Those are two independent claims, and only the first was checked.
A response pairing `variant_1_1` with `segment_2` passed, attaching one
segment's message to another segment's id — a message about the wrong audience,
persisted and indistinguishable from a correct one.

`resolve_variant_reference` is now the single path from provider output to a
database identity. It derives the segment position from the *variant*
reference, requires the claimed `segment_ref` to agree with it, requires that
position to be in range, and then reads both `segment_id` and `segment_name`
from the snapshot. The model's `segment_ref` is never trusted as an identity,
only cross-checked. Mapping happens inside the provider error boundary, so a
mismatch is a controlled `invalid_output` run rather than an escaping
exception — the previous code let `ProviderOutputError` propagate, which would
have surfaced as an unhandled 500 with the run stuck in `running`.

### 18. `schema_version` was written but never read

The registry existed and nothing used it: reads returned raw JSONB, and
`parse_versioned` defaulted a missing version to `v1`. A version field that no
read dispatches on is decoration.

Reads now go through the registry for every payload family and return the
*normalised dump of the validated contract*, so a response cannot carry a field
the contract does not define. The implicit default is gone — a missing
`schema_version` is a stored-integrity error, because assuming `v1` would
silently accept rows written by a future version that dropped the field. Retry
parses its source snapshot the same way rather than calling
`InputSnapshotV1.model_validate` directly.

Unreadable stored JSON fails closed: one fixed sanitized 500, no raw payload or
traceback in the response, logs carrying only the payload kind and exception
class, no write, and no retry run created.

### 19. A newly created run stored unversioned `{}` metadata

`provider_metadata` started as `{}`, which declares no version — so a run was
unreadable by the rule above until it finished. It is now a complete
`ProviderMetadataV1` with `provider_call_count = 0` and absent stage usage from
the moment the row exists, and revision 0005 drops the `'{}'::jsonb` server
default that could reintroduce one.

### 20. Retry rebuilt its inputs from live rows

The most consequential finding. Retry reconstructed the campaign and segment
context from current rows, so an edit between attempts silently changed what
was being "retried" — the new run claimed to retry the old one while sending
different content, which makes the whole provenance envelope pointless.

Retry now reuses the source run's frozen `InputSnapshotV1` exactly, and takes
its own channel/objective/guidance from that snapshot so they cannot disagree
with the context actually sent. It first verifies the campaign still exists,
that the snapshot's `campaign_id` matches, and that every snapshotted segment
still exists under that campaign; if not, it returns 409 with fixed safe text
rather than silently dropping a segment or writing a dangling id.

### 21. Concurrent retries could create unorderable siblings

Nothing prevented two retries of one source, and a stale source could receive
two `interrupted` transitions. The source row is now locked
`SELECT ... FOR UPDATE` in the write transaction that checks eligibility and
creates the replacement, and a **unique index on `retry_of_run_id`** allows at
most one direct retry child. Retrying a failed retry extends a chain; a second
retry of the same source is a 409, and a uniqueness race is translated to the
same 409 so concurrency yields one consistent message. PostgreSQL does not
compare NULLs in a unique index, so ordinary non-retry runs are unaffected.
The lock is released by the commit that precedes any provider call.

### 22. SDK retries made the attempt count a lie

`ChatOpenAI(max_retries=2)` meant one logical stage could become three billed
HTTP requests while `provider_call_count` reported one. It is now
`max_retries=0`: stage invocations equal HTTP requests, and the
application-level retry endpoint is the only retry mechanism. The counter is
also incremented *before* each invocation rather than after success, because a
stage that raises still consumed an attempt. `ProviderMetadataV1` now bounds
`provider_call_count` to 0–3 and requires non-negative usage figures.

### 23. The claim scan revised harmless prose

Treating every standalone "one" through "twelve" in generated output as a
factual claim meant "one community with one clear goal" triggered a finding and
forced a revision. Word numbers are now read from the stored *facts* only — so
"three crossings" still supports generated "3 crossings" — and generated output
is scanned for digits alone.

This is a deliberate, documented false negative: "seven neighbourhoods" in
words is missed where "7 neighbourhoods" is caught. For a bounded MVP a quiet
miss beats automatically rewriting correct sentences, and a test pins the
limitation so the UI cannot later overclaim the detector.

### 24. The fake provider could emit contract-invalid output

It interpolated snapshot fields directly, so a maximum-length Phase 1 campaign
(3000-character background, 1000-character perspective) produced text beyond
`MessageText`'s 1200-character bound. Every snippet is now deterministically
clipped before composition, and a test runs the full workflow with three
segments, two variants each, and every field at its Phase 1 maximum.

It also hard-coded "8,400" and "18" as its seeded *unsupported* figures — which
would be false for a campaign whose own facts mention them. It now picks the
first candidate pair genuinely absent from `campaign_fact_text()`, verified by
a test whose brief deliberately contains both.

### 25. Trace constraints left two columns unconstrained

`ck_message_variants_workflow_consistency` did not mention `revision_reason` or
`revised_claim_scan`, so a `generated` row could carry a revision reason it
never had and a `revised` row could omit the scan of the text it produced.
Revision 0005 pins both in all three states.

### 26. The test-database guard could not be tested

`_reset_test_schema` runs `DROP SCHEMA public CASCADE`. Its name check was
inline, so exercising it meant actually dropping a schema — a safety check
nobody would test. The check is now `assert_is_disposable_test_database`,
callable without a connection, and a stub engine whose `connect()` raises
proves the guard refuses *before* any connection is opened for names like
`civicpulse`, `production`, `civicpulse_testing`, and empty/None.

## Phase 2B — Message Studio UI

### 27. One canonical studio surface, reached from a campaign

The studio lives at `/messages`, with the campaign carried in the query string
(`/messages?campaign=<id>`). Campaign detail links into it rather than
embedding a second copy of the launcher. Two implementations of "generate
messages for this campaign" would drift, and the run trace needs a
deep-linkable URL of its own regardless.

### 28. The workflow trace is derived, never fabricated

The create request is synchronous and the backend emits no per-stage events, so
the five-stage strip is computed from persisted run and variant data *after the
fact*. No stage carries a timestamp, because none is recorded, and the loading
copy says explicitly that there are no live stage updates. A progress animation
implying the client watched the workflow run would be theatre.

### 29. Three views per variant instead of one long column

Final / AI critique / Trace. A reviewer usually wants the current candidate,
sometimes the critique, and occasionally the whole chain. The original text is
never hidden after a revision — the Trace view always shows original, revision
reason, and revision together, which is the single most convincing thing on the
page.

### 30. Review state comes back from the server, never guessed

Every approve, reject, and edit refetches the run rather than patching local
state. The server decides the outcome — an edit resets the review to
`pending` — and a client-side guess would eventually disagree with it.

### 31. Status is text first, colour second

Every chip renders its meaning as words. Tone is supplementary throughout, so
the interface stays readable without colour perception, which also keeps the
critique panel usable when seven ratings appear at once.
