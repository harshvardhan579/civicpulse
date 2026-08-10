# CLAUDE.md

Guidance for Claude Code sessions working in this repository.

## What CivicPulse is

A civic engagement **message and survey intelligence** workspace. It generates
structured campaign messaging from fictional briefs, critiques and revises it
with AI under bounded rules, keeps a human reviewer in the loop, and analyses
synthetic survey responses for sentiment and themes.

**Current phase: 3B complete (Survey Intelligence workspace).** Phase 1's
campaign workspace is tagged `phase-1-complete`. Phase 2 delivers the
generate → critique → deterministic claim check → bounded revision → human
review workflow, its REST API, and the Message Studio UI at `/messages` and
`/messages/runs/:runId`. See [docs/AI_WORKFLOW.md](docs/AI_WORKFLOW.md).

**Phase 3A (Survey Intelligence backend), complete:** CSV import of synthetic
survey responses, all-or-nothing validation, persistence, sentiment
classification by a local BERT-family transformer, aggregates computed from the
stored rows, and human correction stored beside the model label. Phase 3B adds
the workspace at `/surveys` and `/surveys/datasets/:datasetId`: import,
explicit analysis, the sentiment dashboard, the model-versus-effective
comparison, and response review. See
[docs/SURVEY_INTELLIGENCE.md](docs/SURVEY_INTELLIGENCE.md).

**Phase 1 (campaign workspace and persistent domain foundation), complete:**
Fictional campaign briefs, their synthetic audience segments, and an
immutable activity log are persisted in PostgreSQL via Alembic migrations,
exposed through a REST API under `/api/v1`, and fully wired into the
frontend (list/search/filter, create/edit, detail with segment management,
and an activity feed). See [docs/DOMAIN_MODEL.md](docs/DOMAIN_MODEL.md) for
the entities and [docs/DECISIONS.md](docs/DECISIONS.md) for why they're
built the way they are.

## Stack

| Layer     | Choices                                                                       |
| --------- | ----------------------------------------------------------------------------- |
| Frontend  | React 19, Vite 8, JavaScript (not TypeScript), Tailwind CSS v4, React Router 7, Lucide React, Vitest, React Testing Library, Playwright, ESLint |
| Backend   | Python 3.12, FastAPI, Pydantic v2 + pydantic-settings, SQLAlchemy 2.x, Alembic, psycopg 3, pytest, httpx, Ruff, Uvicorn |
| AI        | LangChain (`langchain-core`, `langchain-openai`) for messaging; `transformers` + CPU-only `torch` for local survey sentiment |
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

docker compose exec backend python -m app.scripts.seed_demo   # idempotent demo data
docker compose exec backend alembic heads                     # must be exactly one
docker compose exec backend alembic upgrade head               # normally automatic on container start

docker compose exec backend pytest -q
docker compose exec backend ruff check .
docker compose exec backend ruff format .
docker compose exec backend pip check

docker compose exec frontend npm run test    # single run, not watch
docker compose exec frontend npm run lint
docker compose exec frontend npm run build

cd frontend && npm run test:e2e        # Playwright, from the host, against the running stack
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
9. **Schema changes are migrations.** Never call `Base.metadata.create_all()`
   against a real database and never hand-edit a schema without a matching
   Alembic revision. Autogenerate, then read the result before trusting it —
   it has missed things before (see docs/DECISIONS.md, Phase 1 §3) and
   doesn't always clean up enum types on downgrade (§1 of the same section
   covers the migrations-on-startup entrypoint).
10. **Activity events are a one-way log.** Only
    `app.services.activity.record_event` may insert one, and only after a
    mutation has actually committed something. Do not add a write endpoint
    for activity, and do not emit an event for a no-op update.
11. **The Message Studio workflow is bounded and pure.** `MAX_REVISION_PASSES`
    is 1 and `app/ai/workflow.py` contains no loop over passes. That module
    must never accept a `Session` — it is what makes "no database transaction
    is open across a provider call" structurally true. A run makes at most
    three provider calls (one batched generation, one batched critique, at
    most one batched revision); never add a per-variant call.
12. **The model never sees or supplies a UUID.** It receives temporary
    references (`segment_1`, `variant_1_2`) and may echo only those. Validating
    the reference *set* is not enough: each variant's `segment_ref` must also
    agree with the position derived from its own `variant_ref`, and identity
    must be read from the snapshot. Use `resolve_variant_reference` — it is the
    only sanctioned path from provider output to a database identity.
12a. **`input_snapshot` is a provenance envelope, not the prompt.** It holds
    UUIDs; `build_context_block` is the model-visible projection and must never
    contain one.
12b. **Reads dispatch on `schema_version`.** Go through `parse_versioned` and
    return the validated contract's dump, never raw JSONB. There is no default
    version; unreadable stored JSON is a sanitized 500 with no write.
12c. **Retry reuses the source snapshot exactly** — never rebuild from live
    campaign or segment rows. A run may have at most one direct retry child;
    attempts form a chain.
12d. **`max_retries=0` on the live provider.** Stage invocations equal HTTP
    requests, and `provider_call_count` is incremented before each invocation.
    Never exceed three attempts per run.
13. **Never let provider text escape.** Do not persist, return, or log raw
    provider exception strings, API keys, headers, request bodies, raw
    `AIMessage` objects, or reasoning content. Map failures to a CivicPulse
    `error_code` plus a sentence we wrote; log the exception *class name* only.
14. **Message text never enters an activity description**, generated or
    human-edited. A run emits two run-level events regardless of how many
    variants or provider calls it involved.
15. **A human edit never overwrites AI output.** `original_text` and
    `revised_text` are preserved; an edit writes `human_edited_text`, sets
    `edited_at`, and resets the review to `pending`. Final text is derived,
    never stored.
16. **Versioned JSON dispatches on read.** Persisted contracts are frozen
    `*V1` models; add a `*V2` alongside and register it rather than editing a
    `*V1` that historical rows were written with.
17. **Survey analysis stays local and off OpenAI.** `SurveyAnalyzerProvider`
    has exactly three values — `disabled`, `fake`, `huggingface` — and no
    module under `app/survey` may import `langchain` or `openai`. Adding a
    hosted analyzer would send survey text to a third party; don't.
18. **The fake analyzer never impersonates the model.** It is keyword cues
    plus a SHA-256 fallback (never Python `hash()`, which is salted per
    process). `/survey/config` must keep reporting `is_deterministic_demo`
    truthfully, and no surface may name a transformer that did not run.
19. **A model label is never overwritten and never partially written.**
    Corrections go to `human_sentiment` beside `model_sentiment`; a failed
    analysis clears every model label rather than leaving some rows classified.
    `model_distribution` reports the classifier, `effective_distribution`
    reports the classifier as corrected — both computed from stored rows.
20. **Survey response text never leaves its table.** Not into an activity
    description, not into a log line, not into an error message. Analyzer
    failures log the upstream exception's class name only, because loader and
    tokenizer errors routinely embed the offending input.

## Scope and safety

Out of scope for the project as a whole:

- Real voter data, voter files, or any personally identifying records.
- Individually targeted political persuasion or microtargeting.
- Partisan advocacy. Briefs and messaging are fictional and nonpartisan.

All campaign, audience, message, and survey data is synthetic. Anything that
looks like a statistic must come from real computation over that synthetic data
— never invent numbers for display.

Deferred until their own phases: LangGraph, the Survey UI, topic modelling and
themes, embeddings, clustering, RAG, charts, authentication, Kubernetes, AWS,
Terraform, CI pipelines, Redis/RabbitMQ/Kafka, WebSockets, and background
workers. **No outbound sending of any kind** — no email, SMS, social, or
publication — is in scope for this project at all; nothing may model a
recipient or a delivery.

LangChain and prompts shipped in Phase 2A (`langchain-core` and
`langchain-openai` only — not the umbrella `langchain` distribution, and
explicitly **not** LangGraph: the workflow is acyclic and bounded, and its
state already lives in PostgreSQL).

Survey sentiment shipped in Phase 3A: `transformers` running
`cardiffnlp/twitter-roberta-base-sentiment-latest` locally on CPU, with `torch`
installed from PyTorch's **CPU wheel index** (the default PyPI wheel pulls
~3.5 GB of CUDA packages that cannot run here). Survey analysis is a strictly
separate path from the Message Studio and **must never use OpenAI or any hosted
model** — survey text does not leave the machine.

Campaign models and CRUD, audience segments, and Alembic migrations shipped
in Phase 1 — see above. `is_synthetic` is not a field on any create/update
schema (attempting to set it returns `422`, not a silently-ignored value),
and `AudienceSegment` has no field for demographics, party affiliation, or
any other sensitive trait. The same rule extends to `MessageRun`,
`MessageVariant`, `SurveyDataset`, and `SurveyResponse`: no respondent,
recipient, contact, demographic, party, or device field may be added, and
`tests/test_message_privacy.py` and `tests/test_survey_privacy.py` assert this
against `Base.metadata` so a violation fails the suite rather than only code
review. A survey response belongs to a dataset and to nobody — there is no
respondent id, not even a pseudonymous one, because that would still permit
linking a person's answers across datasets.
