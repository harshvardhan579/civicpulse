# Deployment

How CivicPulse is prepared for a public Railway deployment, what it refuses to
do there, and what to run when something goes wrong.

> CivicPulse is deployed. The public demo runs on Railway at
> [frontend-production-d0ad.up.railway.app](https://frontend-production-d0ad.up.railway.app),
> backed by [backend-production-40fe1.up.railway.app](https://backend-production-40fe1.up.railway.app),
> with a private PostgreSQL service and one replica per application service.
> Both AI providers are the deterministic fakes there, and the deployed smoke
> script below is the check that proves it.

---

## 1. What "public demo" means

`PUBLIC_DEMO_MODE=true` turns CivicPulse into an unauthenticated deployment
anyone can use. That is only defensible because the mode also:

- **refuses to start** unless both AI providers are the deterministic fakes;
- makes one **showcase campaign read-only** at the API, not just in the UI;
- **rate-limits** mutations and caps how much a visitor can store;
- shows a persistent notice saying every AI result is deterministic demo output.

The fail-closed check runs in `create_app` before a port is bound, so a
misconfigured deployment crashes on boot rather than serving something
expensive:

```
Refusing to start in public demo mode: LLM_PROVIDER must be 'fake' (it is 'openai')
```

`disabled` is rejected as well — a demo whose features are switched off is not
a demo. The message names the *setting*, never a value.

## 2. Threat model

Unauthenticated and public, so the assumption is that every request is hostile
and every client-supplied value is a lie.

| # | Risk | Control | Residual |
| - | ---- | ------- | -------- |
| 1 | Visitor edits showcase data | `assert_campaign_mutable` at the root of the aggregate; `403` | none for the showcase |
| 2 | Visitor deletes showcase campaign or dataset | same check, reached through the Phase 3D deletion invariant | none |
| 3 | Direct API calls bypassing the UI | the rule is in the **service layer**; the UI only explains it | none |
| 4 | Mutation flood / storage exhaustion | fixed-window limiter + visitor campaign quota | single-instance limiter, resets on restart |
| 5 | Oversized upload | upload is read with a bound (`MAX_FILE_BYTES + 1`), so a huge body is never fully buffered; 1 MB / 200 rows / 2000 chars enforced server-side | body still traverses the network |
| 6 | Repeated expensive work | second limiter bucket (20/hour) on generation, analysis, and import | shared by everyone behind one NAT |
| 7 | Unsafe CORS | explicit origin allowlist, `allow_credentials=False`, malformed origins fail at startup | CORS is a *browser* policy — see §7 |
| 8 | Forged identity headers | `X-Forwarded-For` is never read; identity is the edge-overwritten `X-Real-IP`, named by `RATE_LIMIT_IDENTITY_SOURCE` — see below | a NAT's users share an identity |
| 8a | Public API schema | `/docs`, `/redoc` and `/openapi.json` are withheld when `APP_ENV=production` | **this is not authentication** — see below |
| 9 | Accidental live provider | fail-closed startup, plus torch/transformers absent from the production image | none |
| 10 | Local historical data leaking into production | production is a **fresh database**; nothing is dumped or copied | none |
| 11 | Cleanup deleting the wrong records | scope is `protection = 'visitor'` **positively**, never "not protected" | none |
| 12 | Half-applied migration or failed seed | migrations run as a pre-deploy step; readiness refuses until a revision is stamped | a failed pre-deploy blocks the release, which is the intent |

**Where client identity comes from (§8).** Not from `X-Forwarded-For`, at
either end of it. Both readings were tried against the live deployment and both
failed:

| Reading | Failure | Evidence |
| --- | --- | --- |
| Right-most entry (the one our own edge appended, unforgeable) | Railway terminates TLS on a **rotating fleet**, so this differs per request and every request gets a private bucket | 40 requests in 11 s, **all allowed** against 30/min |
| Left-most entry (the original client, stable) | a caller prepends their own value and mints a bucket per request | forged header selected a bucket on demand |
| Peer address (`TRUSTED_PROXY_HOPS=0`) | the peer *is* the rotating edge | 40 requests, **all allowed** |

Neither end of that header is both stable and unforgeable, so identity is read
from a single header the edge is known to **overwrite** on every request —
`X-Real-IP` — and which header that is comes from `RATE_LIMIT_IDENTITY_SOURCE`
rather than being inferred from a hop count. The setting is the point: the
value is only as trustworthy as the proxy that sets it, so the deployment
states which one it trusts instead of the code guessing.

When identity cannot be established — header absent, duplicated, or not a
single valid address — the request falls into one shared `unknown` bucket.
Sharing a bucket with strangers is the safe failure; being handed a private one
is not, and a flood of unreadable headers cannot grow the window table either.
Addresses are canonicalised before use, so `::1`, `0:0:0:0:0:0:0:1` and
`[::1]:443` are one caller rather than three.

**Withholding the API schema (§8a) is not a security control.** It removes a
convenience — a browsable list of every mutation a stranger can call — from an
API that remains completely unauthenticated. Nothing about what a request can
*do* changes when `/docs` returns 404: the protection rules in
`app.services.protection` are what refuse a write to the showcase, and they
behave identically either way. Treat this as reduced surface, never as a lock.

**Not addressed, deliberately.** There is no authentication, so anyone can
create and delete their own visitor records; a determined attacker with a pool
of addresses can still exhaust the visitor quota; and the limiter is
per-process, so it resets on restart and would allow the full quota per replica
if the backend were ever scaled past one. All three are acceptable for a
portfolio demo holding nothing but synthetic data, and none of them can reach
the showcase or spend money.

## 3. Data classification

`campaigns.protection` is set on the **root of the aggregate**, so segments,
message runs, variants, survey datasets, responses, and corrections all inherit
one answer.

| Value | Meaning | Mutable | Cleanup candidate |
| ----- | ------- | ------- | ----------------- |
| `none` | An ordinary record. Every pre-Phase-4 row. | yes | **never** |
| `showcase` | Seeded portfolio data. | **no — 403** | never |
| `visitor` | Created by a visitor in public-demo mode. | yes | yes, once expired |

`visitor` is a **positive marker written at creation time**, not the absence of
protection. That distinction is the point: if "temporary" meant "not
protected", every ordinary local record would become a cleanup candidate.

### Protected mutation matrix

Every one returns `403` on a `showcase` campaign or anything beneath it:

| Operation | Enforced in |
| --------- | ----------- |
| Campaign update / delete | `services/campaigns.py` |
| Segment create / update / delete | `services/audience_segments.py` |
| Message run create / retry | `services/message_runs.py` |
| Variant approve / reject / edit | `services/message_review.py` |
| Survey import | `services/survey_datasets.py` |
| Survey analysis (and re-analysis) | `_begin_analysis`, the single analysis gate |
| Sentiment correction / clearing | `services/survey_review.py` |
| Dataset deletion | `assert_deletable`, the Phase 3D invariant |

All of them call one function. Route handlers implement no rules of their own.

## 4. Service topology

Railway runs **three services**. It does not run `docker-compose.yml` — that
file is for local development only.

| Service | Root | Config | Build | Public domain |
| ------- | ---- | ------ | ----- | ------------- |
| Frontend | `frontend/` | `frontend/railway.json` | `Dockerfile.prod` | yes |
| Backend | `backend/` | `backend/railway.json` | `Dockerfile.prod` | yes |
| PostgreSQL | — | Railway plugin | — | **no** |

The database keeps only its private network connection; the backend reaches it
over Railway's internal network.

### Backend

- Start: `uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --workers 1 --proxy-headers`
  via `sh -c` so `$PORT` expands, and `exec` so uvicorn is PID 1 and gets SIGTERM.
- **Pre-deploy:** `alembic upgrade head`. Running it here rather than in the
  container entrypoint means it executes **once per deploy**, not once per
  replica — no two processes race the same revision.
- Healthcheck: `/ready`.
- `numReplicas: 1`, because the rate limiter is in-process. A second replica
  would double every limit and needs a shared store first.
- The image installs the base package only. `torch` and `transformers` live in
  the `local-analyzer` extra and are **absent**, so `huggingface` cannot even
  be imported there. (An earlier draft installed them and produced an 8.4 GB
  image; the current one is ~447 MB.)

### Frontend

Multi-stage: Vite builds, Caddy serves. `try_files {path} /index.html` is what
makes a browser refresh on `/surveys/datasets/<id>` work instead of 404ing.
Hashed assets get a one-year immutable cache; `index.html` gets `no-cache`, or
a deploy would leave browsers asking for asset names that no longer exist.
`/healthz` answers separately from the SPA fallback, so a probe cannot pass
merely because the fallback matched everything.

## 5. Environment matrix

| Variable | Local dev | Railway backend | Railway frontend | Notes |
| -------- | --------- | --------------- | ---------------- | ----- |
| `DATABASE_URL` | Compose default | **Railway-provided** | — | Reference the Postgres service; never hardcode |
| `PORT` | — | **Railway-provided** | **Railway-provided** | Both containers honour it |
| `APP_ENV` | `local` | `production` | — | |
| `PUBLIC_DEMO_MODE` | `false` | `true` | — | |
| `LLM_PROVIDER` | anything | **`fake`** | — | Anything else refuses to start |
| `SURVEY_ANALYZER_PROVIDER` | anything | **`fake`** | — | Anything else refuses to start |
| `OPENAI_API_KEY` | local `.env` only | **absent** | **never** | Not needed; must not be set |
| `CORS_ORIGINS` | `http://localhost:5173` | the frontend's URL | — | Explicit; `*` is refused in demo mode |
| `TRUSTED_HOSTS` | `*` | backend domain | — | |
| `RATE_LIMIT_IDENTITY_SOURCE` | `peer` | `x-real-ip` | — | The header Railway's edge overwrites; see §2 |
| `VITE_API_BASE_URL` | unset | — | **build arg** | Build-time only; see below |

**`VITE_*` is build-time and public.** Vite inlines these values into the
bundle, so setting one on a running container changes nothing until it is
rebuilt, and anything put there is readable by every visitor. A production
build without `VITE_API_BASE_URL` **fails the build** rather than silently
shipping a bundle that points at the visitor's own machine.

Nothing secret ever reaches the frontend: no key, no database URL, no
credential. The built bundle is scanned for exactly that in the release gates.

## 6. Migrations and readiness

1. Railway runs the pre-deploy command: `alembic upgrade head`. A failure
   aborts the deploy — the new version never receives traffic.
2. The container starts. `/health` answers immediately (liveness).
3. `/ready` answers only once PostgreSQL is reachable **and** a schema revision
   is stamped. Verified locally: `503` before the migration, `200` after.

Readiness deliberately does not require a *specific* revision — that would make
every schema change a coordinated two-step release — and never returns the
revision, a connection string, or any driver text.

## 7. CORS is not authorization

CORS tells a *browser* which origins may read a response. It is not
authentication, not authorization, and not a firewall: `curl`, a script, or any
non-browser client ignores it entirely. Every protection that matters here —
showcase read-only, rate limits, quotas — is enforced server-side and applies
to every client equally.

`allow_credentials` is `False` and stays that way. This API has no cookies or
sessions to send, and enabling it would make a wildcard origin illegal and
every listed origin a trust decision.

## 8. Seeding the showcase

Run **once**, after the first successful deploy:

```bash
railway run --service backend python -m app.scripts.seed_public_demo
```

It refuses unless `PUBLIC_DEMO_MODE=true` and both providers are `fake`. It
creates one protected campaign, three synthetic segments, one completed
Message Studio run, and one analysed survey dataset with a human correction —
all through the **real services**, so the stored provenance says `fake` because
`fake` is what ran. Nothing fabricates OpenAI, BERT, or RoBERTa provenance.

It is idempotent: a second run reports `campaign_created=False` and changes
nothing. If a child is missing it repairs just that child.

## 9. Cleaning up visitor data

```bash
railway run --service backend python -m app.scripts.cleanup_public_demo             # dry run
railway run --service backend python -m app.scripts.cleanup_public_demo --confirm
railway run --service backend python -m app.scripts.cleanup_public_demo --older-than 6 --confirm
```

Dry run is the default. It deletes only campaigns marked `visitor` **and**
older than the threshold; showcase and ordinary records are out of scope by
construction, not by ordering. It reports counts and never prints a title,
message, or survey response.

## 10. Smoke testing a deployment

```bash
scripts/smoke_deployed.sh --frontend https://app.example --backend https://api.example
```

26 checks: SPA deep routes, hashed assets, readiness, both providers reporting
`fake`, the showcase visible with its completed run and dataset, a showcase
mutation refused, then a full temporary workflow (create → generate → import →
analyse → correct → delete) and cleanup of only its own records. Exits non-zero
on the first failure. Safe to re-run; each run uses a fresh identifier.

## 11. When something goes wrong

| Symptom | Likely cause | Action |
| ------- | ------------ | ------ |
| Backend crashes on boot with "Refusing to start" | a provider is not `fake` | Fix the variable and redeploy. Do not remove the check. |
| Deploy fails at pre-deploy | migration error | Read the log. The previous version is still serving. |
| `/ready` stays 503 | database unreachable, or no revision stamped | Check the Postgres service and that the pre-deploy step ran |
| Frontend loads, every API call fails | bundle built with the wrong `VITE_API_BASE_URL` | Rebuild with the right value — it cannot be changed at runtime |
| Deep route 404s | SPA fallback not applied | Confirm the Caddyfile shipped and the frontend uses `Dockerfile.prod` |
| Frontend build fails with "VITE_API_BASE_URL is required" | working as designed | Set the build argument |
| Visitors see 429 | rate limit | Expected under load; raise the limit or wait |

**Rolling back.** Redeploy the previous image from Railway's deploy history.
Migrations are additive and are not reverted automatically — every revision has
a tested `downgrade()`, but rolling a schema back is a deliberate manual step,
not part of a rollback.

## 12. Local production verification

The production images can be exercised locally against a throwaway database
before anything is deployed:

```bash
docker compose -f docker-compose.prod-test.yml up -d --build
docker compose -f docker-compose.prod-test.yml exec backend alembic upgrade head
docker compose -f docker-compose.prod-test.yml exec backend python -m app.scripts.seed_public_demo
scripts/smoke_deployed.sh --frontend http://localhost:8098 --backend http://localhost:8099
docker compose -f docker-compose.prod-test.yml down -v
```

It uses its own project name, its own volume, and ports 5599/8099/8098, so the
development stack and its database are untouched.

## 13. What Phase 4B still needs

- A private GitHub repository and a remote.
- A Railway project with the three services, each pointed at its root directory
  and `railway.json`.
- `DATABASE_URL` referenced from the Postgres service.
- The backend variables from §5.
- `VITE_API_BASE_URL` set to the deployed backend URL as a frontend **build
  argument**, and `CORS_ORIGINS` set to the deployed frontend URL — a
  chicken-and-egg pair that resolves by deploying once, reading the assigned
  domains, then setting both and redeploying.
- The seed, run once.
- `scripts/smoke_deployed.sh` against the real URLs.
- Only then: the README, with the live URL, real screenshots, and final counts.
