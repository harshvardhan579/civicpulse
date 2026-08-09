# CLAUDE.md

Guidance for Claude Code sessions working in this repository.

## What CivicPulse is

A civic engagement **message and survey intelligence** workspace. It generates
structured campaign messaging from fictional briefs, critiques and revises it
with AI under bounded rules, keeps a human reviewer in the loop, and analyses
synthetic survey responses for sentiment and themes.

**Current phase: 0 (foundation).** Only the application shell, health/readiness
endpoints, and local orchestration exist.

## Stack

| Layer     | Choices                                                                       |
| --------- | ----------------------------------------------------------------------------- |
| Frontend  | React 19, Vite 8, JavaScript (not TypeScript), Tailwind CSS v4, React Router 7, Lucide React, Vitest, React Testing Library, ESLint |
| Backend   | Python 3.12, FastAPI, Pydantic v2 + pydantic-settings, SQLAlchemy 2.x, psycopg 3, pytest, httpx, Ruff, Uvicorn |
| Data      | PostgreSQL 18 in Docker with a persistent named volume                        |
| Local ops | Docker Compose (no top-level `version` key)                                   |

Tailwind is v4: configuration lives in `frontend/src/index.css` under `@theme`
and the `@tailwindcss/vite` plugin. There is **no** `tailwind.config.js` and no
PostCSS pipeline — do not reintroduce Tailwind v3 patterns.

## Commands

```bash
docker compose up -d --build           # start the stack
docker compose ps                      # service and health status
docker compose logs -f backend         # follow logs
docker compose down                    # stop (add -v to drop the DB volume)

docker compose exec backend pytest -q
docker compose exec backend ruff check .
docker compose exec backend ruff format .

docker compose exec frontend npm run test    # single run, not watch
docker compose exec frontend npm run lint
docker compose exec frontend npm run build
```

## Ports

- Frontend `5173`, API `8000`.
- PostgreSQL is published on host **5433** → container **5432**, because host
  5432 may already be taken by a native PostgreSQL install. Never bind anything
  to host 5432, and never point a container at `localhost:5433` — containers
  reach the database at `postgres:5432`.

## Working rules

1. **Inspect before editing.** Read the files you are about to change and the
   code that calls them. Do not overwrite work you have not read.
2. **Preserve existing behaviour.** Health and readiness semantics, the port
   mapping, and the API response shapes are load-bearing.
3. **No unrelated refactors.** Keep a change scoped to what was asked. Propose
   larger cleanups separately instead of bundling them.
4. **Add tests with behaviour.** New endpoints and components ship with tests.
   Never weaken, skip, or delete a test to make a run pass, and never write
   placeholder assertions such as `assert True`.
5. **Fix warnings; do not silence them.** No blanket lint suppressions, no
   swallowed exceptions, no empty implementations that look complete.
6. **Never commit or push without explicit approval.** Do not add a Git remote
   or create a GitHub repository unless asked.
7. **Never log or commit secrets.** API keys belong in a local `.env` only.
   `.env.example` holds empty placeholders.
8. **Respect phase scope.** Do not add dependencies for deferred features.

## Scope and safety

Out of scope for the project as a whole:

- Real voter data, voter files, or any personally identifying records.
- Individually targeted political persuasion or microtargeting.
- Partisan advocacy. Briefs and messaging are fictional and nonpartisan.

All campaign, audience, message, and survey data is synthetic. Anything that
looks like a statistic must come from real computation over that synthetic data
— never invent numbers for display.

Deferred until their own phases: campaign models and CRUD, audience segments,
Alembic migrations, OpenAI/LangChain/LangGraph and prompts, message generation,
survey upload, sentiment analysis, embeddings, clustering, charts,
authentication, Kubernetes, AWS, Terraform, CI pipelines, Redis/RabbitMQ/Kafka,
and background workers.
