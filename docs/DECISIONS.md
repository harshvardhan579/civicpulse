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
