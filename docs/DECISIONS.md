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

## Phase 3A — Survey Intelligence backend

### 32. Three analyzer providers, none of them hosted

`disabled` / `fake` / `huggingface`. There is deliberately no OpenAI option and
no room to add one by configuration: survey responses are the most
person-adjacent text in the product, and the way to guarantee they are never
sent to a third party is to have no code path that could send them. A test
asserts the enum's exact membership and that nothing under `app/survey` imports
`langchain` or `openai`, so the guarantee is structural rather than a
convention someone remembers.

`disabled` is the default. A fresh clone downloads nothing and analyses
nothing until asked.

### 33. RoBERTa, run locally, loaded lazily

`cardiffnlp/twitter-roberta-base-sentiment-latest` — a BERT-family
architecture, three classes, small enough to run on CPU in the existing
container. Loading happens on the first `classify` call, never at import or
startup: the weights are ~500 MB and download on first use, and making `/ready`
depend on a model download would mean a cold container reports unhealthy for
reasons that have nothing to do with the API.

The model's confidence is stored because it is real output, and documented as
what it is — the model's own probability for the class it picked, not a measure
of correctness. It was not trained on civic surveys and is not fine-tuned.

### 34. `torch` comes from the CPU wheel index

The default PyPI `torch` wheel pulls the entire CUDA stack: roughly 3.5 GB of
`nvidia-*` and `triton` packages, none of which can execute in a CPU-only
container on aarch64. Installing from `https://download.pytorch.org/whl/cpu`
first, before the editable install, took the addition from ~4.9 GB to ~1.2 GB.
The ordering matters — the resolver needs a satisfying build in hand before
`pip install -e .` asks for one.

### 35. The fake analyzer is honest about being fake

Keyword cues, then a SHA-256 digest of the text for anything uncued. SHA-256
rather than Python's `hash()`, which is salted per process and would hand a
demo different sentiment on every restart. It reports `model_name` as
`civicpulse-deterministic-v1`, `/survey/config` reports
`is_deterministic_demo: true`, and the config endpoint returns an empty `model`
unless a real model is selected — naming a transformer that is not going to run
would be the most casually dishonest thing in the codebase.

### 36. Import and analysis are separate calls

A classifier failure must not cost a validated upload, and a failed dataset
must be re-analysable without re-uploading. So import validates and persists
`pending`, and `/analyze` is its own request with its own lifecycle.

The lifecycle is `pending → running → succeeded | failed`, with a CHECK
constraint that makes `succeeded` impossible without analyzer provenance and a
finish time. The database cannot hold a result claiming success without
recording what produced it.

### 37. The row lock guards the check-and-set, not the inference

`_begin_analysis` takes `SELECT … FOR UPDATE`, checks eligibility, writes
`running`, and commits — deliberately, so the state becomes visible to other
requests and the lock is released before the slow part. Classification then
runs with **no transaction open**; `app.survey` never receives a session, so
that cannot regress. A second short transaction writes every label and the
terminal state together.

A second `/analyze` gets `409`, with different wording for `running` than for
`succeeded`: one resolves itself, the other needs a fresh import. A succeeded
dataset is never silently re-analysed, because its labels are what a reviewer
has been correcting.

The lock is tested by holding a conflicting row lock with raw SQL and setting
`lock_timeout` on the contender. That test fails if `with_for_update()` is
removed — a plain `SELECT` reads straight past another transaction's row lock —
and a companion test proves a plain read does *not* block, so the timeout can't
be mistaken for evidence of something else.

### 38. A failed analysis clears every model label

Not "keeps what it got". A partially classified dataset would produce
aggregates that look complete and are wrong. Failure writes a sanitized
`error_code` and `error_message` and nulls every `model_sentiment`, so the only
two readings of a dataset are "not analysed" and "fully analysed".

### 39. Corrections sit beside model labels, never over them

`human_sentiment` is a separate column; `model_sentiment` and
`model_confidence` are immutable after analysis. That yields two aggregates
that are both real — `model_distribution` (what the classifier said) and
`effective_distribution` (what a reviewer would stand behind) — and it means
the correction rate is a measurable property of the pair rather than something
lost on write. Clearing a correction restores the model's label as effective;
correcting a row to the label it already has is a no-op and emits no event.

### 40. Whitespace-only rows are rejected, not skipped

A wholly empty line is trailing-newline noise and is ignored. A line containing
spaces is a row whose response is blank, and it fails the import. The
distinction matters because silently dropping a row changes every downstream
count without telling anyone — and all-or-nothing import means a dataset's
`response_count` always means what it says.

Duplicate response text is allowed for the same reason: two synthetic
respondents may legitimately answer identically, and deduplicating would
distort the aggregates.

### 41. Parser and analyzer errors describe structure, never content

CSV errors name a header, a row number, or a limit — never the offending text.
Analyzer failures log the upstream exception's class name only, because
`transformers` loader and tokenizer errors routinely embed the input. Both are
pinned by tests that plant a canary string and assert it appears in neither the
log nor the response body. Activity descriptions carry counts and the dataset
name, and nothing else.

### 42. No respondent identity exists anywhere

No respondent id, no pseudonymous hash, no IP, no session, no linking key of
any kind — a pseudonym would still permit joining one person's answers across
datasets. A response belongs to a dataset and to nobody. The privacy test
enumerates both tables' columns by underscore-separated token (so
`segment_label` and `source_filename` aren't flagged for containing "age" and
"name") and fails on anything that reads as personal data.

### 43. Migration 0006 was written by hand

Autogenerate emitted `sentiment_label` twice, omitted the new enum types from
the downgrade, and omitted the four new activity event values entirely. This is
the third migration in the project where autogenerate's output could not be
trusted as written. The hand-written revision adds enum values inside
`autocommit_block()` with `ADD VALUE IF NOT EXISTS`, creates both new types
with `checkfirst=True`, references them with `create_type=False`, and on
downgrade drops the survey types, deletes only Phase 3 activity rows, and
recreates the activity enums without the Phase 3 values — since PostgreSQL has
no `DROP VALUE`.

## Phase 3A correction — analysis invariants

### 44. A misbehaving analyzer must not strand a dataset

The original `analyze_dataset` caught `AnalyzerError` and nothing else. Anything
else — a `ValueError` from coercing a non-numeric score, an `AttributeError`
from a malformed result — escaped the function with the row still marked
`running`. Since `_begin_analysis` answers `409` for a running dataset, that
dataset became permanently unanalysable with no path back through the API. A
stranded dataset is worse than a recorded failure, so the classify block now
catches any exception, maps a non-`AnalyzerError` to a sanitized inference
failure, and logs only the upstream class name.

Predictions are also validated before anything is written: a result that is not
a list of well-formed `SentimentPrediction`s with an in-range confidence is a
controlled `AnalyzerOutputError`, not a `KeyError` two lines later. `succeeded`
is therefore unreachable from output that would leave a row unlabelled.

No database trigger was added. The cross-table invariant — succeeded implies
every response is labelled — is enforced by the analysis transaction and pinned
by tests that fail against the previous implementation.

## Phase 3B — Survey Intelligence workspace

### 45. The workspace mirrors the Message Studio's shape

`/surveys` with the campaign in the query string, plus a deep-linkable
`/surveys/datasets/:datasetId`. The same reasoning as decision 27: the backend's
dataset endpoints are campaign-scoped, the selection has to survive a reload,
and a campaign detail page should link *into* one canonical surface rather than
embedding a second copy of it. Consistency between the two features is also
worth something on its own — a reviewer who has used one already knows the
other.

### 46. Stored provenance and runtime configuration are different things

Two components that could have been one: `SurveyAnalyzerBadge` reads
`/survey/config` and describes what the *next* analysis would use;
`datasetProvenance()` reads a dataset's own columns and describes what produced
*that* result. They are deliberately separate functions so no call site can
substitute one for the other.

The visible consequence is the point: after Phase 3A's validation the runtime
went back to `fake`, and the transformer-analysed datasets still read "Local
transformer · RoBERTa · cardiffnlp/…". Relabelling them to match the current
setting would be the single most misleading thing this feature could do.

### 47. Actions follow backend state exactly

Pending offers *Analyze*; running offers nothing and says a second run is
refused; succeeded offers nothing at all; failed offers an explicit *Retry*.
Every one of those mirrors what the API would actually answer, so the UI never
presents a button whose only outcome is an error. There is no automatic
analysis after import and no automatic retry after failure — both are the kind
of helpfulness that spends someone's CPU without being asked.

### 48. Nothing is computed in the browser

Counts, percentages, and the mean confidence are rendered exactly as the API
returns them. Recomputing a percentage client-side would eventually disagree
with the server over rounding, and there would be no way to say which number
was right. `SentimentDistribution` derives only one thing — a bar segment's
width — and even that is stated exactly in the adjacent legend.

### 49. A correction adds a slot; it never replaces one

The response card renders the model's label in its own labelled slot whether or
not a correction exists. A correction adds a second slot beside it and a note
saying the original is preserved. The layout states the data contract
structurally, so the interface would have to be rebuilt to start implying that
a correction overwrites the model — which is exactly the property worth making
hard to break.

The two distributions are shown side by side for the same reason, with a
sentence explaining why they differ, and the copy says a correction "does not
train or alter the model" because the most natural wrong assumption about this
feature is that it does.

### 50. A separate sentiment colour scale

`positive` / `caution` were already spoken for by application state, and
"negative sentiment" is a finding rather than a warning. Three new tokens
(teal-green, gold, coral) each meet 4.5:1 on the surface colour, and every use
is paired with a text label and an icon — the colour is redundant, never the
carrier.

### 51. Cards at every width, not a table

The response text is the widest content on the page and the thing being judged.
A table forces horizontal scrolling at 390 px to read it, so review is a card
list at all sizes; the labelled slots stack at narrow widths and sit in a row
from `sm` upward.

### 52. Client-side display limiting, with the true total always stated

The detail endpoint returns every response — there is no server-side response
pagination, and the 200-row ceiling is what makes that acceptable. The UI
renders 25 at a time behind an explicit "Show N more of M" control and always
states the real total, so the display strategy never hides how much data
exists.

### 53. Refreshing after a save must not blank the page

`useApiResource` sets `status: 'loading'` on a refresh while keeping the
previous data. The detail page originally returned a full-page spinner for any
loading status, so every correction replaced the whole view and threw away the
reader's scroll position mid-review. The guard is now `loading && !data`, with a
small "Updating…" indicator instead. Caught by a component test, not by looking
at it.

## Phase 4B.2 — live deployment verification

### 54. The rate limiter's client identity must be the left-most forwarded entry

The limiter derived its bucket key by counting in from the right of
`X-Forwarded-For`: with one trusted proxy it took the right-most entry, on the
reasoning that our own edge appended it and a client cannot forge it. That is
the correct instinct and the wrong outcome. Railway terminates TLS on a
rotating fleet, so the right-most entry differs between requests; every request
got its own bucket and the limiter never bound. It passed every unit test,
because a test constructs one request at a time and never varies the proxy.

Found only by measuring the deployment: 40 requests in 11 seconds were all
allowed against a documented limit of 30 per minute. Setting
`TRUSTED_PROXY_HOPS=0` — falling back to the peer address — behaved identically,
which ruled out the header parsing and pointed at the rotating edge itself. The
discriminator was supplying a fixed `X-Forwarded-For` by hand: throttling
appeared immediately (20 of 40 refused), proving the limiter worked and only its
identity was unstable.

The fix takes `hops[0]`, the original client. This is spoofable — a caller who
sets the header chooses their own bucket — and that is a genuine reduction in
what the control promises. It is still the right trade, because the previous
behaviour promised more and delivered nothing. The limiter's job is to bound
accidental hammering and casual abuse; the hard bound on what a visitor can
leave behind is the database-backed quota, which counts stored rows and no
header can influence. `test_a_rotating_edge_still_shares_one_bucket` pins the
regression by varying the proxy across twenty requests from one client.

The general lesson is the one worth keeping: a security control that is only
ever exercised against a synthetic request can be inert in production while
every test agrees it works.

### 55. Identity comes from a header the edge overwrites, named by configuration

Decision 54 replaced one broken reading of `X-Forwarded-For` with another. The
right-most entry could not be forged but changed per request behind a rotating
edge, so the limiter never bound. The left-most entry was stable but is a value
the caller prepends, so anyone could mint a bucket per request. Both were
measured against the live deployment; both failed. The mistake was treating a
list a caller can write to as a source of identity at all.

Identity now reads one header that the edge **overwrites** on every request,
and the deployment names which one through `RATE_LIMIT_IDENTITY_SOURCE` rather
than the code inferring it from a hop count. That setting is the substance of
the fix, not ceremony: the value is exactly as trustworthy as the proxy in
front of it, so trusting a header is a deployment fact that has to be stated.
`peer` remains the default and is right for a direct connection; `x-real-ip` is
right behind Railway and wrong anywhere the header is merely passed through.

Failure is conservative in the direction that costs an attacker rather than
pays them. An absent, duplicated, or malformed header yields one shared
`unknown` bucket: unidentifiable callers are throttled *together*. The
tempting alternative — falling back to the peer address — would have quietly
restored the original defect, because the peer is the rotating edge. Addresses
are canonicalised first, so one IPv6 caller cannot become three buckets by
spelling itself three ways.

What this still does not do is authenticate anyone. A pool of addresses defeats
it, and it resets on restart. The bound that actually holds is the
database-backed visitor quota, which counts stored rows.

### 56. The API schema is withheld in production, and that is not a control

`/docs`, `/redoc` and `/openapi.json` return 404 when `APP_ENV=production`,
via `openapi_url=None` — both renderers read that schema, so withholding it is
what closes them, rather than a middleware path blacklist that the next route
would slip past.

Worth being precise about what this buys, because it is easy to overclaim: the
API is unauthenticated either way. Hiding the schema removes a browsable index
of every mutation a stranger can call; it changes nothing about whether those
mutations succeed. The showcase is protected by `app.services.protection`,
which does not know or care whether `/docs` is served.

The environment check is deliberately positive — only the exact string
`production` counts — so a typo in `APP_ENV` cannot enable a production-only
relaxation by accident. Here the relaxation is harmless, which makes it a good
place to establish the habit rather than a bad one.
