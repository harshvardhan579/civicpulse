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

## Status: Phase 3B complete — Survey Intelligence workspace

Phase 1 delivered the persistent campaign workspace: campaign briefs, the
synthetic audience segments they account for, and an activity log, backed by
PostgreSQL through Alembic migrations with a full REST API and UI.

**Phase 2 adds the AI Message Studio, end to end.** From a stored brief and its
selected synthetic segments it generates structured message variants, runs a
structured critic over every one, applies a deterministic unsupported-claim
check, revises flagged variants **at most once**, and routes every candidate
through human approve / reject / edit — with the whole trace persisted and
reload-safe.

The workflow is LangChain-backed, makes **at most three provider calls per run**
regardless of variant count, and ships with a deterministic fake provider so the
feature is fully demoable and testable without an API key or a paid call.

**Phase 3A adds the Survey Intelligence backend** (product-story item 5):
CSV import of synthetic survey responses, validation, persistence, sentiment
classification by a **local BERT-family transformer**, aggregate results, and
human correction stored beside the model's label rather than over it. Survey
text never leaves the machine — the analyzer has no hosted option, and OpenAI
is not involved. A deterministic fake analyzer keeps the feature demoable and
testable with no model download. See
[docs/SURVEY_INTELLIGENCE.md](docs/SURVEY_INTELLIGENCE.md).

**Phase 3B adds the Survey Intelligence workspace**: a campaign-scoped surface
at `/surveys`, CSV import, explicit analysis, a sentiment dashboard, and a
review experience where a human correction is stored **beside** the model's
label and visibly never over it — the model and effective distributions are
shown side by side.

![Survey Intelligence dataset](docs/screenshots/survey-dataset-dashboard-1440x900.png)

![Message run trace](docs/screenshots/message-run-trace-1440x900.png)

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
- **AI Message Studio** (Phase 2): a launcher at `/messages` and a
  deep-linkable run trace at `/messages/runs/:runId`, plus `message_runs` and
  `message_variants` tables, a `generate → critique → bounded revise` workflow
  built on LangChain, a deterministic unsupported **digit-based** numeric/date
  claim scan that can force a revision the model did not ask for, versioned
  provenance snapshots validated on every read, retry that reuses the original
  snapshot exactly, and human approve/reject/edit — all under
  `/api/v1/message-studio` and `/api/v1/message-runs`. The run trace shows the
  five workflow stages, all seven critique dimensions, the deterministic claim
  findings, and the original alongside every revision. See
  [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md).
- **Survey Intelligence backend** (Phase 3A): `survey_datasets` and
  `survey_responses` tables, CSV import with all-or-nothing validation,
  a `pending → running → succeeded | failed` analysis lifecycle guarded by a
  row lock, sentiment classification through a pluggable analyzer
  (`disabled` / `fake` / `huggingface`), aggregates computed from the stored
  rows, and human corrections kept separate from model labels — all under
  `/api/v1/survey`, `/api/v1/survey-datasets`, and
  `/api/v1/campaigns/{id}/survey-datasets`. No respondent identity is stored
  anywhere. See [docs/SURVEY_INTELLIGENCE.md](docs/SURVEY_INTELLIGENCE.md).
- **Survey Intelligence workspace** (Phase 3B): `/surveys` with a campaign
  selector and truthful analyzer badge, `/surveys/datasets/:datasetId` with
  provenance, a sentiment distribution with exact counts and an accessible text
  equivalent, model-versus-effective comparison, response review with
  correction and clearing, and a "Survey Intelligence" entry on campaign
  detail. Every number is computed by the backend from stored rows.
- Documentation of the domain model (see [docs/DOMAIN_MODEL.md](docs/DOMAIN_MODEL.md))
  and a guided demo script (see [docs/DEMO.md](docs/DEMO.md)).

**What does not exist yet** — themes/topic modelling, embeddings/clustering, RAG, trend charts,
authentication, and any cloud/CI/queue infrastructure. Those arrive in later
phases; see [Scope and safety](CLAUDE.md#scope-and-safety) for the full
boundary.

### Using the Message Studio

It is **off by default** so a fresh clone makes no AI calls:

```bash
# Deterministic demo provider — no key, no network, no cost.
LLM_PROVIDER=fake docker compose up -d backend

# Live provider — requires both values; put the key in a local .env only.
LLM_PROVIDER=openai OPENAI_API_KEY=... LLM_MODEL=gpt-4o-mini \
  docker compose up -d backend

curl -sS http://localhost:8000/api/v1/message-studio/config
```

`/config` reports whether the studio is usable and whether the active provider
is the deterministic demo. It never returns the key, a key prefix, or a key
length.

### Using Survey Intelligence

Also off by default, and it has no credential of any kind — the analyzer is
either a local model or a deterministic stand-in.

```bash
# Deterministic demo analyzer — no model, no download, no network.
SURVEY_ANALYZER_PROVIDER=fake docker compose up -d backend

# The real local transformer (cardiffnlp/twitter-roberta-base-sentiment-latest).
# The first analysis downloads ~500 MB into the civicpulse_hf_cache volume.
SURVEY_ANALYZER_PROVIDER=huggingface docker compose up -d backend

curl -sS http://localhost:8000/api/v1/survey/config
```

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
docs/       Architecture decisions, domain model, the AI workflow, survey
            intelligence, and a demo script
```

Design and scope decisions are recorded in [docs/DECISIONS.md](docs/DECISIONS.md).
The persisted domain — entities, relationships, and why the audit columns
work the way they do — is in [docs/DOMAIN_MODEL.md](docs/DOMAIN_MODEL.md).
The bounded AI message workflow is in [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md),
and the survey pipeline in [docs/SURVEY_INTELLIGENCE.md](docs/SURVEY_INTELLIGENCE.md).
A guided walkthrough of the running app is in [docs/DEMO.md](docs/DEMO.md).
Conventions for AI coding sessions are in [CLAUDE.md](CLAUDE.md).
