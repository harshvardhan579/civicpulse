# CivicPulse

A civic-engagement workspace that drafts campaign messaging through a bounded,
human-reviewed AI workflow and analyses survey sentiment without ever
overwriting what the model said.

[**Try the live demo →**](https://frontend-production-d0ad.up.railway.app)
&nbsp;·&nbsp;
[![CI](https://github.com/harshvardhan579/civicpulse/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/harshvardhan579/civicpulse/actions/workflows/ci.yml)

![A completed message run on the read-only showcase campaign: the run's status and figures, the guidance it was given, and the bounded AI workflow recorded step by step — generation, AI critique, deterministic claim check, bounded revision, and the human review still outstanding](docs/screenshots/message-run-review-1440x900.png)

> Everything in the demo is fictional. No real voter data, no real campaign, no
> outbound sending of any kind, and no hosted model is called — the public
> deployment runs deterministic stand-in providers.

## What CivicPulse does

Two workflows sit on one persistent domain model.

**Message Studio** takes a fictional campaign brief and its synthetic audience
segments and produces message variants through five stages: generation, an AI
critique, a *deterministic* claim check that flags numbers absent from the
brief, at most one bounded revision, and a human review that never overwrites
what the AI produced. Every run records which provider answered, how many calls
it made, and the prompt and schema versions in force.

**Survey Intelligence** imports synthetic CSV survey responses with
all-or-nothing validation, classifies sentiment as an explicit second step, and
lets a reviewer correct any label. The correction is stored *beside* the model's
label, never on top of it, so the dashboard can show the classifier's result and
the human-corrected result side by side and you can see exactly where they
disagree.

## Two-minute tour

1. **[Overview](https://frontend-production-d0ad.up.railway.app)** — counts computed from live database state, plus the activity log.
2. **Campaigns → the showcase campaign** — a fictional brief with guardrails and three audience segments. Edit controls are absent and the page says why: it is read-only so the demo always looks the same.
3. **Messages** — open the completed run. The five workflow steps and their outcomes are recorded down the page, each draft sits above its own AI critique and claim scan, and the provider call budget is in the technical provenance disclosure at the bottom.
4. **Surveys → the dataset** — the sentiment dashboard, with *Model result* and *Effective result* shown separately.
5. **Create your own campaign** — then everything above is editable, including import, analysis and corrections.

## Core capabilities

| Capability | Where it lives |
| --- | --- |
| Campaign briefs, guardrails, audience segments | `/campaigns`, `POST/PATCH/DELETE /api/v1/campaigns` |
| Bounded generate → critique → claim check → revise → review | `/messages`, `app/ai/workflow.py` |
| Deterministic unsupported-number detection | `app/ai/claim_scan.py` |
| Human edits that preserve the original AI text | `PATCH /api/v1/message-runs/{id}/variants/{id}` |
| CSV import with all-or-nothing validation | `app/survey/csv_import.py` |
| Sentiment analysis as an explicit, separate step | `POST /api/v1/survey-datasets/{id}/analyze` |
| Corrections stored beside the model label | `PUT/DELETE …/responses/{id}/sentiment` |
| Immutable activity log | `app/services/activity.py` |
| Read-only showcase vs. disposable visitor records | `app/services/protection.py` |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React 19 SPA<br/>React Router 7 · Tailwind v4"]
  end
  subgraph API["FastAPI · Python 3.12"]
    R["REST /api/v1"]
    W["Bounded AI workflow<br/>no DB session held across a provider call"]
    S["Survey analyzer<br/>local only"]
    P["Protection + rate limiting"]
  end
  DB[("PostgreSQL 18<br/>Alembic migrations")]
  LLM["Message provider<br/>fake · OpenAI via LangChain"]

  UI -->|JSON| R
  R --> P
  P --> W
  P --> S
  W --> LLM
  R --> DB
  W --> DB
  S --> DB
```

The workflow module is deliberately **acyclic and pure**: it never receives a
database session, which is what makes "no transaction is open across a provider
call" a structural property rather than a convention. A run makes at most three
provider calls — one batched generation, one batched critique, at most one
batched revision — regardless of how many variants it produces.

## AI and provider design

The message provider is an interface with two implementations. A **deterministic
fake** produces stable, inspectable output with no network call. A **live
adapter** built on `langchain-core` and `langchain-openai` calls OpenAI when you
supply a key locally.

**The public deployment runs the fake, on purpose.** Four reasons, in order of
weight: a recruiter clicking the link should see the same thing every time;
an unauthenticated demo that could spend money on a stranger's request is a
liability; nothing anyone types should be shipped to a third party; and the
running cost stays predictable. Startup **fails closed** if the deployment is
configured for public demo mode with a live provider, and the production image
does not contain `torch` or `transformers` at all.

Provenance is recorded per run and never rewritten: a dataset analysed by one
analyzer keeps saying so even after the runtime is reconfigured. No surface
names a model that did not actually run.

## Survey intelligence design

Analysis is **local only** — no module under `app/survey` may import
`langchain` or `openai`, because survey text should not leave the machine. Two
analyzers exist: a deterministic demo analyzer (keyword cues with a SHA-256
fallback, honestly labelled as *not* a trained model) and a local
transformer path using `cardiffnlp/twitter-roberta-base-sentiment-latest` on
CPU, available as an optional install for local use.

The label rule is the interesting part. A model label is **never overwritten and
never partially written**: a correction writes a separate human label, and a
failed analysis clears every model label rather than leaving half the rows
classified. A survey response belongs to a dataset and to nobody — there is no
respondent id, not even a pseudonymous one, because that would still permit
linking a person's answers across datasets.

## Reliability and safety controls

- **Read-only showcase.** Protection is set on the aggregate root, so segments, runs, variants, datasets and responses all inherit it. Enforced in the **service layer** — the UI only explains the rule.
- **Rate limiting and quotas.** Fixed-window limits on mutations plus a database-backed cap on stored visitor campaigns.
- **Explicit CORS allowlist**, `allow_credentials=false`, and a trusted-host allowlist. Malformed origins fail at startup.
- **No provider text escapes.** Failures map to an internal error code and a sentence we wrote; only the exception's class name is logged.
- **Schema changes are migrations.** Eight hand-written Alembic revisions, single head.
- **API schema withheld in production** — reduced surface, explicitly *not* authentication.

## Stack

**Frontend** React 19 · Vite 8 · JavaScript · Tailwind CSS v4 · React Router 7 · Vitest · Playwright
**Backend** Python 3.12 · FastAPI · SQLAlchemy 2 · Pydantic v2 · Alembic · psycopg 3 · Ruff · pytest
**AI** `langchain-core` + `langchain-openai` for messaging; `transformers` + CPU-only `torch` for local sentiment
**Data & ops** PostgreSQL 18 · Docker Compose · GitHub Actions · Railway

## Run it locally

```bash
cp .env.example .env          # fake providers by default; no key needed
docker compose up -d --build
```

Frontend on `5173`, API on `8000`. PostgreSQL publishes on host **5433** (not
5432, which a native install often occupies).

```bash
docker compose exec backend python -m app.scripts.seed_demo   # idempotent demo data
```

## Testing and verification

| Suite | Count | How to run |
| --- | --- | --- |
| Backend (pytest) | **550** | `docker compose exec backend pytest -q` |
| Frontend (Vitest) | **427** | `docker compose exec frontend npm run test` |
| End-to-end (Playwright) | **95** | `cd frontend && npm run test:e2e` |
| Public-demo end-to-end | **7** | `cd frontend && npm run test:e2e:public-demo` |
| Deployed smoke | **26/26** | `scripts/smoke_deployed.sh --frontend <url> --backend <url>` |

Counts verified at commit `728849d` on 2026-08-12. CI runs the backend and
frontend suites plus a full production-style stack — real containers, real
migrations, real Playwright — on every push.

The browser suites are not only happy paths. They drive the real API against a
real database: generating a message run through the deterministic provider,
approving, rejecting and editing its variants, retrying a failed run into a
separate child run, and proving the parent is left exactly as recorded. Each
one asserts the exact request payload, that one explicit action sends exactly
one request, and that nothing is written while a page is merely being read.

## Engineering decisions worth reading

[`docs/DECISIONS.md`](docs/DECISIONS.md) records the reasoning behind each
phase, including the mistakes. A few that shaped the design:

- **The model never sees a UUID.** It receives temporary references and may echo only those; identity is resolved from a stored snapshot. Validating the reference *set* was not enough — each variant's segment reference also has to agree with the position implied by its own reference.
- **A limiter that never binds is worse than a spoofable one.** Keying rate limits on the unforgeable end of `X-Forwarded-For` failed in production because the edge terminates TLS on a rotating fleet: 40 requests in 11 seconds all passed a limit of 30/minute. Found by measuring the deployment, not by testing it.
- **Autogenerated migrations are not trustworthy.** Every revision here is hand-written and round-tripped, after autogenerate missed things more than once.
- **Versioned JSON dispatches on read.** Stored contracts are frozen; a new version is added alongside rather than editing one that historical rows were written with.

## Limitations

Stated plainly, because they are design choices rather than oversights:

- **The public demo is unauthenticated.** Anyone can create and delete their own records. Nothing protects the showcase except server-side rules, and nothing needs to — all data is synthetic.
- **The rate limiter is process-local.** It resets on restart and would allow the full quota per replica, so the deployment is pinned to one. It bounds accidental hammering, not a determined attacker.
- **Production providers are deterministic stand-ins.** The live OpenAI path exists and is exercised by tests, but the deployed demo does not call it.
- **Visitor records are quota-bounded and disposable**, and may be cleaned up.
- **No agents, no retrieval, no vector search.** The AI workflow is a fixed, acyclic, three-call pipeline with a human at the end. That is the design, not a stepping stone.

## Documentation

| Document | What it covers |
| --- | --- |
| [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md) | The message workflow, its contracts and its bounds |
| [`docs/SURVEY_INTELLIGENCE.md`](docs/SURVEY_INTELLIGENCE.md) | Import, analysis, corrections and aggregates |
| [`docs/DOMAIN_MODEL.md`](docs/DOMAIN_MODEL.md) | Entities, relationships and privacy constraints |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Why things are built the way they are |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Production topology, threat table and configuration |
| [`docs/DEMO.md`](docs/DEMO.md) | A guided walkthrough with screenshots |

## Scope

Out of scope for this project, permanently: real voter data, individually
targeted persuasion, partisan advocacy, and **outbound sending of any kind** —
no email, SMS, social or publication. Nothing here models a recipient or a
delivery.

---

<sub>Additional screenshots: [campaign workspace](docs/screenshots/campaign-workspace-desktop.png) · [survey dashboard](docs/screenshots/survey-intelligence-desktop.png) · [overview](docs/screenshots/overview-desktop.png) · [mobile](docs/screenshots/campaign-mobile.png)</sub>
