# CivicPulse

**Message & Survey Intelligence**

CivicPulse is a civic engagement research workspace. It is being built to draft
structured campaign messaging against fictional briefs, subject that messaging
to AI criticism and bounded revision, keep a human reviewer in the loop, and
then analyse synthetic survey responses for sentiment and recurring themes —
feeding what it learns back into the next round of message generation.

> **All data in CivicPulse is fictional and synthetic.** Campaign briefs,
> audience segments, messages, and survey responses are invented for research
> and demonstration. No real voter data is used, and the project does not
> support individually targeted political persuasion.

## Status: Phase 1

Phase 1 adds a persistent campaign workspace on top of the Phase 0
foundation: campaign briefs, the synthetic audience segments they account
for, and an activity log — all backed by PostgreSQL through Alembic
migrations, with a full REST API and a working UI.

**What exists today**

- FastAPI backend with `/health` (liveness) and `/ready` (liveness +
  PostgreSQL `SELECT 1`), plus a versioned REST API under `/api/v1` for
  campaigns, audience segments, activity, and a workspace overview.
- SQLAlchemy 2.x models and Alembic migrations, applied automatically on
  container startup — the schema is never created ad hoc.
- An idempotent demo seed (`python -m app.scripts.seed_demo`) that creates
  two fictional campaigns with synthetic audience segments, safe to re-run.
- React + Vite frontend: a responsive shell and navigation, an Overview page
  driven entirely by computed data, a searchable/filterable campaign list,
  create/edit forms, a campaign detail page with full segment management,
  and a workspace-wide activity feed.
- Backend and frontend unit/component test suites, a Playwright end-to-end
  workflow test against the live stack, linting, and a production frontend
  build.
- Documentation of the domain model (see [docs/DOMAIN_MODEL.md](docs/DOMAIN_MODEL.md))
  and a guided demo script (see [docs/DEMO.md](docs/DEMO.md)).

**What does not exist yet** — AI message generation and critique, survey
upload, sentiment analysis, embeddings/clustering, charts, authentication,
and any cloud/CI/queue infrastructure. Those arrive in later phases; see
[Scope and safety](CLAUDE.md#scope-and-safety) for the full boundary.

## Requirements

Docker and Docker Compose. Node 22 and Python 3.12 are only needed if you
want to run a service outside its container, or run the Playwright E2E test
from the host.

## Run it locally

```bash
cp .env.example .env      # optional; Compose falls back to the same defaults
docker compose up -d --build
docker compose ps
```

Migrations run automatically as the backend container starts (`alembic
upgrade head`, before Uvicorn). To populate the two fictional demo
campaigns:

```bash
docker compose exec backend python -m app.scripts.seed_demo
```

The seed is idempotent — re-running it skips anything already present and
never overwrites a row you've since edited by hand.

| Service     | URL                            |
| ----------- | ------------------------------- |
| Frontend    | http://localhost:5173          |
| API         | http://localhost:8000          |
| API docs    | http://localhost:8000/docs     |
| Liveness    | http://localhost:8000/health   |
| Readiness   | http://localhost:8000/ready    |
| PostgreSQL  | localhost:**5433**             |

### A note on the database port

The container listens on **5432** internally and is published on host port
**5433**, leaving host port 5432 free for any native PostgreSQL install.

- From the host (psql, GUI tools): `localhost:5433`
- From another container: `postgres:5432`

Stop the stack with `docker compose down`, or `docker compose down -v` to also
discard the database volume.

## Validate

```bash
# Configuration and containers
docker compose config
docker compose ps

# API
curl -sS http://localhost:8000/health
curl -sS http://localhost:8000/ready
curl -sS http://localhost:8000/api/v1/overview

# Migrations
docker compose exec backend alembic heads     # exactly one head
docker compose exec backend alembic current

# Backend: tests, lint, and dependency check
docker compose exec backend pytest -q
docker compose exec backend ruff check .
docker compose exec backend ruff format --check .
docker compose exec backend pip check

# Frontend: tests, lint, and production build
docker compose exec frontend npm run test
docker compose exec frontend npm run lint
docker compose exec frontend npm run build

# End-to-end (from the host, against the running stack — installs its own
# browser once with `npx playwright install chromium`)
cd frontend && npm run test:e2e
```

## Repository layout

```
backend/    FastAPI application, SQLAlchemy models, Alembic migrations,
            services, tests, and container definition
frontend/   React + Vite application, components, pages, unit/component
            tests, a Playwright E2E spec, and container definition
docs/       Architecture decisions, domain model, and a demo script
```

Design and scope decisions are recorded in [docs/DECISIONS.md](docs/DECISIONS.md).
The persisted domain — entities, relationships, and why the audit columns
work the way they do — is in [docs/DOMAIN_MODEL.md](docs/DOMAIN_MODEL.md).
A guided walkthrough of the running app is in [docs/DEMO.md](docs/DEMO.md).
Conventions for AI coding sessions are in [CLAUDE.md](CLAUDE.md).
