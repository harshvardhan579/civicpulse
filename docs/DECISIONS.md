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
