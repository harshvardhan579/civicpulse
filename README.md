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

## Status: Phase 0

Phase 0 is the foundation only — a running frontend, a running API, a
PostgreSQL service, and the checks that prove they are wired together.

**What exists today**

- FastAPI backend with `/health` (liveness) and `/ready` (liveness + PostgreSQL
  `SELECT 1`), plus OpenAPI docs.
- React + Vite frontend shell: navigation foundation, Phase 0 empty state, and a
  live backend connection indicator.
- PostgreSQL 18 with a persistent named volume.
- Docker Compose orchestration for all three services.
- Backend and frontend test suites, linting, and a production frontend build.

**What does not exist yet** — campaign models, CRUD endpoints, audience
segments, database migrations, AI message generation, survey uploads, sentiment
analysis, and charts. Those arrive in later phases.

## Requirements

Docker and Docker Compose. Node 22 and Python 3.12 are only needed if you want
to run a service outside its container.

## Run it locally

```bash
cp .env.example .env      # optional; Compose falls back to the same defaults
docker compose up -d --build
docker compose ps
```

| Service     | URL                            |
| ----------- | ------------------------------ |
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

# Backend: tests and lint
docker compose exec backend pytest -q
docker compose exec backend ruff check .

# Frontend: tests, lint, and production build
docker compose exec frontend npm run test
docker compose exec frontend npm run lint
docker compose exec frontend npm run build
```

## Repository layout

```
backend/    FastAPI application, tests, and container definition
frontend/   React + Vite application, tests, and container definition
docs/       Architecture decisions
```

Design and scope decisions are recorded in [docs/DECISIONS.md](docs/DECISIONS.md).
Conventions for AI coding sessions are in [CLAUDE.md](CLAUDE.md).
