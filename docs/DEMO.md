# Demo script

A ten-minute guided walkthrough of the Phase 1 campaign workspace. Everything
shown is fictional and synthetic — see
[Scope and safety](../CLAUDE.md#scope-and-safety).

## Setup

```bash
docker compose up -d --build
docker compose exec backend python -m app.scripts.seed_demo
```

Open http://localhost:5173. The seed creates two fictional campaigns:

- **Fictional Safe Routes to School Initiative — Cedar Hollow** (`ready`, 3
  synthetic audience segments)
- **Fictional Community Cooling Access Initiative — Port Alder** (`draft`, 2
  synthetic audience segments)

Re-running the seed command is safe — it reports what it skipped and never
overwrites a campaign you've since edited:

```
Seed complete: campaigns inserted=0 skipped=2 | segments inserted=0 | totals: campaigns=2, audience_segments=5
```

## Walkthrough

### 1. Overview

Land on `/`. Every number on this page — total campaigns, the status
breakdown, audience segments, recent campaigns, recent activity — is a live
database query (`GET /api/v1/overview`), not a fixture. Point out the
**Synthetic demo** badges and the footer disclaimer: nothing on this page is
invented for display, and nothing pretends to be real.

### 2. Campaigns list

Open **Campaigns**. Search for "cedar" — the query hits `title`,
`issue_area`, and `jurisdiction`. Clear it and filter by status
(**Draft**/**Ready**/**Archived**) instead. Both are server-side (`GET
/api/v1/campaigns?q=...&status=...`), and the URL's page size and offset
drive the pagination control at the bottom.

### 3. Campaign detail

Open the Cedar Hollow campaign. The full brief — objective, background,
proposed action, key facts, guardrails — and its three audience segments are
one `GET /api/v1/campaigns/{id}` call (segments are eager-loaded, not a
second round trip per card). Each segment shows its perspective and its
priorities/concerns/information-needs as tags; none of these fields describe
a real or identifiable person.

### 4. Create a campaign

Click **New campaign**. Fill in a title, issue area, jurisdiction, the three
narrative fields, and try adding a couple of **Key facts** — the add/remove
list control keeps each row's identity stable as you add and remove entries.
Submit. You land on the new campaign's detail page, created as `draft` by
default.

### 5. Add and edit an audience segment

From that new campaign, click **Add segment**, fill in a name and
perspective, and submit — the card appears without a page reload. Click the
pencil icon to edit it, change something, and save. Try adding a segment
with the *same name in different casing* as an existing one — the API
rejects it with a `409` and the form shows the message inline, proving the
case-insensitive uniqueness rule.

### 6. Edit the campaign and change its status

Click **Edit** on the campaign itself, change the status from `draft` to
`ready`, and save. Then open **Activity**.

### 7. Activity feed

Every action from steps 4–6 appears here, newest first, in plain language:
"Campaign created," "Audience segment added," "Audience segment updated,"
"Campaign status changed." Each entry that still has a campaign links back
to it. Filter by event type to isolate just the status changes. This feed is
generated only by successful, validated mutations — a failed submission or a
no-op edit (saving without changing anything) produces no entry, which you
can verify by re-submitting the edit form unchanged and confirming the feed
doesn't grow.

### 8. Delete

Delete the campaign you created in step 4 (not one of the two seeded ones —
see the note below). Confirm through the dialog; notice the button disables
itself while the request is in flight. You're returned to the campaigns
list, and the campaign's own **Campaign deleted** activity entry survives
the deletion — open **Activity** again and it's still there, just no longer
linked to a page that exists anymore.

### 9. Mobile layout

Resize the browser (or open dev tools' device toolbar) below the `lg`
breakpoint. The sidebar collapses to a brand row with a menu button; opening
it shows a drawer listing **every** navigation item — Overview, Campaigns,
Activity, and the "Later" placeholders for Messages, Survey Data, and
Insights — with nothing hidden or requiring horizontal scrolling to
discover.

## A note on demo data hygiene

The two seeded campaigns are meant to stay stable across a demo session —
don't delete them. If you want to show the create/edit/delete flow, create a
throwaway campaign for it (as in steps 4–8 above) rather than modifying the
seeded ones. The Playwright E2E suite (`frontend/e2e/campaign-workflow.spec.js`)
follows the same rule: it only ever touches campaigns it created itself,
named with an `E2E-` prefix, and cleans up by exact title match.

## Resetting

To start over with a clean database:

```bash
docker compose down -v   # drops the named Postgres volume — destructive
docker compose up -d --build
docker compose exec backend python -m app.scripts.seed_demo
```

Short of that, deleting campaigns through the UI (or `DELETE
/api/v1/campaigns/{id}`) and re-running the seed command is enough to bring
the two demo campaigns back without touching anything else.

## Message Studio walkthrough (Phase 2)

The recruiter-facing part of the demo. Roughly five minutes.

### Setup

The studio is **off by default** so a fresh clone makes no AI calls. Start the
deterministic demo provider — no key, no network, no cost:

```bash
LLM_PROVIDER=fake docker compose up -d backend
curl -sS http://localhost:8000/api/v1/message-studio/config
```

`configured: true` and `is_deterministic_demo: true` means you are ready. The
endpoint never returns the key, a key prefix, or a key length.

### 1. Launch from a campaign

Open a seeded campaign and click **Open Message Studio**. The campaign is
carried in the URL (`/messages?campaign=<id>`), so the studio is linkable and
survives a reload. Point out the **Deterministic AI demo** badge: everything
about to happen is real code on a real workflow, with a stand-in model.

### 2. Configure the run

Select both audience segments, keep **Community update** / **Explain the
proposal**, and set 2 variants per segment. The chip updates to **4 variants**
and states *at most 3 provider calls*.

Add creative guidance — "Keep it plain and practical; lead with the timeline."
Note the line under the field: guidance steers **tone and emphasis only** and is
never treated as factual evidence. Facts come exclusively from the stored brief.

### 3. Run the bounded workflow

Click **Generate and evaluate**. The request is synchronous, and the loading
copy says so: there are no live stage updates, and the completed trace appears
when the workflow finishes. Nothing pretends to stream.

### 4. Read the trace

The run page is the centrepiece.

- **Header** — the run's status, how many audience segments and drafts it
  produced, how much human review is outstanding, whether anything was revised,
  absolute start and finish times, and the campaign title *as it was when the
  run happened* (from the frozen snapshot, not the live row).
- **Bounded AI workflow** — five steps derived from stored data, as a numbered
  record rather than a progress bar: Generation, AI critique, Deterministic
  claim check, Bounded revision, Human review. Each carries a state word —
  *Complete*, *Skipped*, *Did not complete*, *Not reached*, *Waiting on you* —
  and it states plainly that revision runs **at most once**. It closes by
  saying what finishing the workflow does *not* establish: not accuracy, not
  compliance, not approval.
- **Drafts by audience segment**, each showing the final draft first, with two
  disclosures beneath it:
  - **AI critique** — all seven dimensions as `strong`/`adequate`/`weak` with
    reasoning. These are labelled *model judgments*, not scores.
  - **Generation and revision trace** — why the variant was written that way,
    the original draft beside the revision that replaced it, the claim scan on
    each, and the revision decision and *why*.
- **Technical provenance**, collapsed at the bottom — provider and model,
  **3 of 3 maximum** provider calls, token usage, prompt and schema version.
  Useful to an engineer, noise to everyone else, so it is not in the way.

Open the trace of a flagged variant. The claim check names the exact
values it found — e.g. `8,400` and `18` — because they do not appear anywhere in
the stored brief. The revision reason then reads *"critic requested revision;
unsupported numeric/date claim (8,400, 18)"*, and the revised candidate has
them removed. The original is never hidden.

Be precise about what this check is: a deterministic comparison of
**digit-based** numbers, percentages, currency, and years against the stored
brief. It is not fact checking, and it does not see unsupported qualitative
claims or invented names.

### 5. Human review

Approve one variant. Edit another — the dialog states that saving returns it to
**awaiting review**, because an edited message has not been approved yet — then
re-approve it. Reject a third. The AI original and any revision are preserved
underneath every human edit.

### 6. Prove it persists

Reload the page. Every decision, every critique, and both texts of every revised
variant are still there. Open **Activity**: the run emits exactly two run-level
events plus one per human decision — not one per provider call, and never the
message text itself.

### What to say about the engineering

- **Three calls, not thirteen.** Generation, critique, and revision are each
  batched across every variant. Six variants still cost at most three calls, and
  a clean run costs two.
- **Bounded, not agentic-in-the-hand-wavy-sense.** `MAX_REVISION_PASSES = 1`,
  and the workflow module contains no loop over passes.
- **No transaction is open across a model call.** A short transaction creates
  the run and commits; the provider is called with nothing open; a second short
  transaction persists the outcome. The workflow module never even accepts a
  database session, so it cannot regress.
- **The model never sees or supplies a UUID.** It gets temporary references
  (`segment_1`, `variant_1_2`) and its claimed segment must agree with the one
  derived from the variant reference before anything is written.

### Fake versus live, honestly

`LLM_PROVIDER=fake` is a deterministic stand-in: same input, same output, no
network, no cost. It exists so the workflow, the tests, and this demo are
reproducible.

`LLM_PROVIDER=openai` with a key and model runs the same code against a real
model.

### Live-provider smoke test — 2026-08-09

The live path has been exercised **once**, deliberately and under a hard budget:

| | |
| --- | --- |
| Date | 2026-08-09 |
| Provider / model | `openai` / `gpt-4o-mini` |
| Live runs performed | **1** (one campaign, one segment, one variant) |
| Actual provider calls | **2 of 3** — generation and critique |
| Bounded revision | **Skipped**: the critic requested none and the deterministic claim check found nothing |
| Terminal status | `succeeded` |
| Tokens reported | 3,057 total (2,591 in / 466 out), 7,034 ms |
| Run id | `3b7bf7f9-43b0-40dc-9950-3bba711d88cb` |

What it demonstrated: the real model returned output satisfying the generation
contract, a critique populating **all seven dimensions** with differentiated
ordinal ratings and per-dimension reasoning, and a clean deterministic claim
scan. The trace persisted — a fresh `GET` after the run returns the same
`openai` / `gpt-4o-mini` provenance, the same seven dimensions, and working
approve / reject / edit controls, and it stays readable after the runtime is
switched back to the fake provider.

The runtime was **restored to `LLM_PROVIDER=fake` immediately afterwards**, so an
ordinary backend recreation cannot start billing. The tracked default in
`.env.example` remains `disabled`; only an ignored local `.env` selects a
provider.

This was one small validation run, not a production trial. It does not
demonstrate broad validation, absence of hallucination, complete fact checking,
strict OpenAI JSON Schema mode, streaming, or any real campaign use — and the
deterministic claim check remains a digit-based comparison against the stored
brief, nothing more.

---

## Survey Intelligence walkthrough (Phase 3B)

Product-story item 5, after message generation and human review. The UI is at
`/surveys`, and every campaign detail page links into its own datasets.

### Setup

```bash
# Deterministic demo analyzer — no model download, no network, no cost.
SURVEY_ANALYZER_PROVIDER=fake docker compose up -d backend
```

The workspace works with the analyzer switched off too: importing still
succeeds and existing results stay readable, with analysis disabled and an
explanation of why. Worth showing for ten seconds — it is the honest state a
fresh clone starts in.

A ready-made synthetic CSV lives at
[frontend/e2e/fixtures/synthetic-survey-responses.csv](../frontend/e2e/fixtures/synthetic-survey-responses.csv):
six invented civic comments, two of each sentiment.

### 1. Open the workspace

Sidebar → **Surveys**. The badge in the corner names the analyzer the *next*
run would use — "Deterministic demo analyzer", never "BERT".

![Survey Intelligence workspace](screenshots/survey-workspace-1440x900.png)

Pick the fictional Safe Routes campaign. Datasets are campaign-scoped, so the
selection is carried in the URL and survives a reload.

### 2. Import a CSV

**Import CSV** opens a dialog that states every constraint up front: the
required `response` column, the optional `segment` column, the 1–200 response
range, the 2000-character limit, the 1 MB cap, and that import is
all-or-nothing.

![CSV import](screenshots/survey-import-1440x900.png)

Two sentences worth reading aloud: responses are stored *against the dataset
and against nobody*, and **importing does not start analysis**.

### 3. Analyse, explicitly

The new dataset appears as **Pending** with an **Analyze responses** button.
Nothing runs until it is pressed — no automatic analysis, and no automatic
retry if it fails.

Statuses are text and icon, never colour alone: Pending, Analyzing, Complete,
Failed. A running dataset offers no second run (the API answers `409`); a
completed one offers no re-run at all, because that would discard the labels a
reviewer has been correcting.

### 4. Read the results

![Dataset dashboard](screenshots/survey-dataset-dashboard-1440x900.png)

Everything on this page is computed by the backend from stored rows — counts,
percentages, and the mean confidence. Nothing is derived in the browser.

Note what the analyzer panel says: for the dataset above it reports **Local
transformer · RoBERTa · cardiffnlp/twitter-roberta-base-sentiment-latest**,
because that is what actually produced it during the Phase 3A validation, even
though the runtime is now the deterministic analyzer. A dataset's stored
provenance is authoritative; switching the analyzer does not retitle history.

The mean confidence is labelled *the model's own probability, not a measure of
correctness*. That distinction is the point of the next step.

### 5. Model versus effective — the idea worth demoing

![Model versus effective](screenshots/survey-model-vs-effective-1440x900.png)

Two distributions, side by side:

- **Model result** — what the classifier said. Never modified by a correction.
- **Effective result** — the model result as corrected by a reviewer.

With no corrections they are identical and the page says so. Correct one
response and they diverge, with a sentence explaining exactly why.

### 6. Correct a response

Every response shows its model label, that label's confidence, and the
effective result. Correcting one **adds** a reviewer's judgement beside the
model's answer; it never replaces it.

![Response review](screenshots/survey-response-review-1440x900.png)

Say the line on the card out loud: *Original model result preserved. The
correction changes the effective result only.* The model's `neutral` and its
91.6% are still there, still stored, and the correction does not train or alter
anything.

Clear the correction and the effective distribution returns to the model
distribution exactly.

### 7. Filter, and prove persistence

The filter is on **effective** sentiment — a human correction wins — and the UI
says so rather than leaving it ambiguous. Reload the page: the correction is
still there, because it was never client state.

### 8. Mobile

At 390 × 844 the response review becomes stacked cards rather than a scrolling
table, and the analytics remain meaningful rather than collapsing to a header.

![Mobile analytics](screenshots/survey-dataset-mobile-390x844.png)
![Mobile response card](screenshots/survey-response-mobile-390x844.png)

### What to say about the engineering

- Import and analysis are **separate endpoints**, so a classifier failure never
  costs a validated upload and a failed dataset can be re-analysed without
  re-uploading.
- The analysis transaction takes a row lock for the check-and-set, commits
  `running`, then classifies **with no transaction open**, then writes every
  label and the terminal state together. A failure clears every model label
  rather than leaving a half-classified dataset that reads as finished.
- Corrections are a separate column. `model_sentiment` and `model_confidence`
  are immutable after analysis, which is what makes two honest distributions
  possible.
- No respondent identity is stored anywhere — no id, no hash, not even a
  pseudonymous key, because that would still permit linking answers across
  datasets.
- Survey analysis **cannot reach a hosted model**. The analyzer enum has three
  values and none is OpenAI, and a test asserts no module under `app/survey`
  imports `langchain` or `openai`.

### What this is not

Not a survey platform, and not evidence about public opinion — six or two
hundred synthetic sentences demonstrate a pipeline, nothing more. No topics, no
themes, no summaries, no trends over time, no demographic findings, no accuracy
score, and no claim that the model understands intent or was trained on
CivicPulse data. The classifier is a stock public model applied off the shelf,
and its errors are the errors of a stock public model — which is exactly why
human correction is part of the product rather than an afterthought.
