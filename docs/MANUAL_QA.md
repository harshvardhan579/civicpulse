# Manual acceptance testing

A scripted pass over everything CivicPulse does, in the order the product story
tells it: campaign workspace → audience → message generation → critique and
human review → survey intelligence and correction.

Every check states the **steps**, the **expected result**, the **API or state
transition** underneath, **what it demonstrates**, and a one-line **interview
answer** for the question it invites.

> All data used here is synthetic. Nothing in this document requires a paid
> model call, a model download, or a network request to a third party.

---

## Before you start

```bash
docker compose up -d
docker compose ps                      # three services, all healthy
curl -sS localhost:8000/ready          # 200
```

Expected runtime for the whole pass:

| Setting | Value | Why |
| ------- | ----- | --- |
| `LLM_PROVIDER` | `fake` | deterministic message generation, no cost |
| `SURVEY_ANALYZER_PROVIDER` | `fake` | deterministic sentiment, no model download |

Confirm both without reading any secret:

```bash
curl -sS localhost:8000/api/v1/message-studio/config | grep -o '"provider":"[a-z]*"'
curl -sS localhost:8000/api/v1/survey/config        | grep -o '"provider":"[a-z]*"'
```

Generate the CSV fixtures this document refers to:

```bash
docker compose exec backend python -m app.scripts.generate_qa_fixtures
```

They land in `backend/artifacts/manual-qa/` — an ignored directory — with a
`manifest.json`. See [§14](#14-csv-fixture-manifest).

Open **http://localhost:5173**.

---

## 1. Navigation and campaign scoping

**Steps.** Look at the sidebar. Click each of Overview, Campaigns, Activity,
Messages, Surveys. Narrow the window below 1024 px and open the hamburger menu.

**Expected.** Five working destinations plus **Insights**, which is visibly
marked `LATER` and is not a link. The mobile drawer lists exactly the same
items — it reads from the same source.

**Underneath.** `NAV_ITEMS` in `src/lib/navigation.js` is the single source for
both the desktop sidebar and the mobile drawer.

**Demonstrates.** Two surfaces rendering one list, so they cannot drift.

> *"An earlier version defined the item list twice and the mobile menu silently
> lost items. One array, two consumers, and a test that asserts the labels."*

---

## 2. Campaign workflow

**Steps.** Campaigns → search and filter by status → **New campaign** → fill the
brief → save → open it → **Edit** → change status to Ready → save.

**Expected.** The list filters live; the detail page shows the brief, its
status chip, and a **Synthetic** badge. Editing returns you to the detail page
with the new values.

**Underneath.** `GET /api/v1/campaigns?q=&status=`, `POST /api/v1/campaigns`,
`PATCH /api/v1/campaigns/{id}`. Each mutation appends one activity row.

**Demonstrates.** A persisted domain with server-side search and filtering, not
client-side array filtering over a full download.

> *"Search and status filtering are query parameters, so the page never depends
> on having every campaign in memory."*

**Also check.** Try to set `is_synthetic` through the API:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' -X POST localhost:8000/api/v1/campaigns \
  -H 'Content-Type: application/json' -d '{"is_synthetic": false}'
```

Expect **`422`**. Conclusive, but read it precisely: the body omits every
required field, so a 422 is guaranteed either way. What it *does* prove, taken
with the response body, is that `is_synthetic` is never echoed back as an
accepted field — it is not on any create or update schema, so it cannot be set
at all. The stronger proof is the backend test suite, which asserts the field
is absent from `CampaignCreate` and `CampaignUpdate` directly.

---

## 3. Audience definition

**Steps.** On a campaign, **Add segment** → name, perspective, priorities,
concerns, information needs → save → edit it → delete it.

**Expected.** Segments appear as cards with their list fields. Deleting asks
for confirmation.

**Underneath.** `POST|PATCH|DELETE /api/v1/campaigns/{id}/segments[/{sid}]`.

**Demonstrates.** A modelled audience with no sensitive attributes: there is no
field for demographics, party, or any protected trait, and a test asserts that
against the table metadata.

> *"The absence is enforced by a test over `Base.metadata`, not by a comment
> asking people not to add one."*

---

## 4. Message Studio — generation under the fake provider

**Steps.** Campaign detail → **Open Message Studio** → confirm the campaign is
preselected → pick one or two segments → choose a channel and objective → set
variants per segment → **Generate**.

**Expected.** A chip reading **Deterministic AI demo**. After a moment the run
trace opens with variants grouped by segment.

**Underneath.** `POST /api/v1/campaigns/{id}/message-runs`, then a redirect to
`/messages/runs/{runId}`. The workflow makes **at most three** provider calls
per run regardless of variant count — one batched generation, one batched
critique, at most one batched revision.

**Demonstrates.** A bounded, inspectable workflow rather than an open-ended
agent loop.

> *"`MAX_REVISION_PASSES` is 1 and the workflow module contains no loop over
> passes. It also never receives a database session, which is what makes 'no
> transaction is open across a provider call' structurally true rather than a
> convention."*

---

## 5. Critique, claim check, and human review

**Steps.** On the run trace, read the five-stage strip, open a variant's
**AI critique** view, then its **Trace** view. Approve one variant, reject
another, and edit a third. Reload the page.

**Expected.** Seven critique dimensions with individual ratings and reasons.
Any deterministic claim findings are listed separately from the critique. The
Trace view shows the original text, the revision reason, and the revision
together. After an edit, the variant shows **Human edited** and its review
returns to pending.

**Underneath.** `PATCH /api/v1/message-runs/{runId}/variants/{variantId}`.
An edit writes `human_edited_text` and sets `edited_at`; it never overwrites
`original_text` or `revised_text`, and final text is derived on read.

**Demonstrates.** The same preservation rule the survey feature uses — the
machine's output and the human's judgement are separate columns.

> *"An edit resets review to pending on purpose: the thing that was approved is
> no longer the thing on screen."*

---

## 6. Historical Message Studio provenance

**Steps.** Open the run recorded during the one authorised live validation:

`/messages/runs/3b7bf7f9-43b0-40dc-9950-3bba711d88cb`
(campaign: *Fictional Safe Routes to School Initiative — Cedar Hollow*)

**Expected.** It still renders, still reports provider `openai` and model
`gpt-4o-mini`, and its review controls still work — even though the runtime is
now `fake`.

**Underneath.** Provider and model are columns on `message_runs`, written when
the run executed. Nothing reads the current configuration to label a stored run.

**Demonstrates.** Provenance belongs to the record, not to the environment.

> *"Switching the provider back must not retitle history. The same rule governs
> survey datasets."*

*Do not press Retry on this run.* Retry re-executes with the **current**
provider; under `fake` that is free and harmless, but it adds a run and there
is no reason to.

---

## 7. Survey Intelligence — navigation and scoping

**Steps.** Sidebar → **Surveys**. Then separately: a campaign detail page →
**Survey Intelligence**.

**Expected.** `/surveys` with a campaign selector. From campaign detail you
arrive at `/surveys?campaign=<id>` with that campaign already chosen. Reload —
the selection survives.

**Underneath.** Dataset endpoints are campaign-scoped
(`/api/v1/campaigns/{id}/survey-datasets`), so the campaign lives in the URL.

**Demonstrates.** One canonical surface, deep-linkable, matching the Message
Studio's shape.

> *"Two implementations of 'show this campaign's datasets' would drift. One
> surface, with the campaign in the query string."*

---

## 8. CSV import — the focus regression

**Steps.** Select a campaign → **Import CSV** → **type** a multi-word name such
as `QA 30 Response Dataset` (type it, do not paste) → choose
`valid-30-mixed.csv` → **Import responses**.

**Expected.**
- The dialog opens with the cursor already in **Dataset name**, not on the ✕.
- Every character appears; focus never jumps.
- Choosing a file does not disturb the typed name.
- A green notice: *Imported 30 responses as "…". It is pending.*

**Underneath.** `POST /api/v1/campaigns/{id}/survey-datasets` as
`multipart/form-data`.

**Demonstrates.** The fix for the defect found in the first manual pass.

> *"`Dialog` listed `onClose` as an effect dependency, and every caller passes
> an inline arrow. Each keystroke re-rendered the dialog, changed that
> identity, and re-ran the initial-focus effect onto the close button — where
> the next space bar dismissed the dialog. `onClose` now lives in a ref and the
> effect depends only on `open`."*

**Also check the constraints panel** lists: required `response` column, optional
`segment`, 1–200 responses, 2000 characters each, UTF-8, 1 MB, all-or-nothing.

---

## 9. Pending state and explicit analysis

**Steps.** Look at the new dataset in the list. Do not press anything for a
moment. Then press **Analyze responses**.

**Expected.** Status **Pending**, no analyzer named, and no "Analyzed by" line.
Nothing happens until you press the button. Then the dataset detail opens with
results.

**Underneath.** Import and analysis are separate endpoints;
`POST /api/v1/survey-datasets/{id}/analyze` moves `pending → running →
succeeded`.

**Demonstrates.** No hidden work, and a classifier failure never costs a
validated upload.

> *"Import validates and persists. Analysis is a second, explicit call, so a
> failed dataset can be re-analysed without re-uploading."*

**State-specific actions to confirm:**

| Status | Offered | Why |
| ------ | ------- | --- |
| Pending | **Analyze responses** | ready to classify |
| Analyzing | nothing, plus an explanatory line | a second POST is a `409` |
| Complete | **View results** only | re-running would discard corrections |
| Failed | **Retry analysis** | explicit, never automatic |

---

## 10. Fake analyzer presentation, and historical RoBERTa provenance

**Steps.** Note the badge at the top right of `/surveys`. Then open:

`/surveys/datasets/42688494-764a-493b-9234-3d651da2e102`
*Fictional Safe Routes pulse check (local transformer smoke test)* on
*Fictional Safe Routes to School Initiative — Cedar Hollow*

(A second one exists: `9a11bace-bfca-494a-9956-948b57847858`, *…(warm-cache
timing)*.)

**Expected.** The workspace badge says **Deterministic demo analyzer**. That
dataset's Analyzer card says **Local transformer / RoBERTa ·
cardiffnlp/twitter-roberta-base-sentiment-latest**, with `v1` and a mean
confidence of 94.2%. The two statements coexist and both are true.

**Underneath.** The badge reads `/survey/config` (what would run next); the card
reads the dataset's own `analyzer_provider` / `analyzer_model` columns.

**Demonstrates.** Runtime configuration and stored provenance are separate
concepts, computed by separate functions.

> *"Nothing may name a model that did not run. The fake analyzer reports
> `is_deterministic_demo: true` and an empty model string precisely so no
> surface can imply otherwise."*

Confirm the deterministic analyzer never claims to be BERT anywhere on screen.

---

## 11. Sentiment analytics, and model versus effective

**Steps.** On a completed dataset, read the Analysis metrics, then the two
distributions. Check the counts against the response list below.

**Expected.** Total, per-class counts and percentages, mean model confidence
labelled *the model's own probability, not a measure of correctness*, and the
number human-reviewed. With no corrections the two distributions are identical
and the page says so.

**Underneath.** `GET /api/v1/survey-datasets/{id}` returns
`model_distribution`, `effective_distribution`, `total_responses`,
`corrected_count`, and `average_model_confidence`, all computed from stored
rows.

**Demonstrates.** No statistic is invented, and none is recomputed in the
browser.

> *"A percentage recomputed client-side would eventually disagree with the
> server over rounding and nothing would say which was right."*

**Accessibility check.** The bar is `aria-hidden`; a full sentence carries the
same information. Every class shows a label, an icon, and a count — remove
colour and the page still reads. A class with zero responses shows `0 · 0.0%`
rather than vanishing.

---

## 12. Filtering, correcting, clearing, and persistence

**Steps.**
1. **Filter by effective sentiment:** press **Negative (n)**, then **All**.
2. On any response, press a different label under **Correct to:**.
3. Read the model slot on that card.
4. Press the same label again.
5. **Clear correction**.
6. Reload the page at each stage.

**Expected.**

| Action | Expected |
| ------ | -------- |
| Filter | only matching responses; the true total still stated |
| Correct | a **Human-reviewed** slot appears; the model's label *and confidence remain*; *Original model result preserved* |
| — | effective distribution moves; model distribution does not; the page explains why |
| Same label again | nothing changes, no new activity event |
| Clear | effective distribution returns to the model distribution exactly |
| Reload | every state above survives |

**Underneath.** `PUT|DELETE /api/v1/survey-datasets/{id}/responses/{rid}/sentiment`.
The correction is written to `human_sentiment`; `model_sentiment` and
`model_confidence` are immutable after analysis. Every action refetches — the
server decides the outcome.

**Demonstrates.** The central data contract of the feature.

> *"The model result and the human judgement are different columns, so both
> distributions are real and the correction rate is measurable. A correction
> does not train or alter anything — the copy says so explicitly, because that
> is the most natural wrong assumption."*

**Filter semantics.** The label says *effective* sentiment and means it: a
corrected response filters under the human's label, matching
`?sentiment=` on the API.

---

## 13. Deleting a dataset

Deletion is **permanent**. It removes the imported responses, their model
results, and any human corrections. It does **not** remove the campaign, its
other datasets, its audience segments, or any Message Studio work.

**Steps.** Open a dataset → **Delete dataset** (top right, beside the status
chip) → read the confirmation → **Cancel** → reopen → **Delete dataset**.

**Expected confirmation.**

> **Delete “{dataset name}”?**
> This permanently removes the imported responses, analysis results, and human
> corrections.
> ⚠ This action cannot be undone.
> [ Cancel ] [ Delete dataset ]

**Underneath.** `DELETE /api/v1/survey-datasets/{id}` → `204 No Content`. One
transaction: the dataset row goes, its responses follow by `ON DELETE CASCADE`,
and a single `survey_dataset.deleted` activity event is written recording the
name and counts — never response text.

**Demonstrates.** A destructive action with a real confirmation, an atomic
transaction, and a scope that stops exactly at the dataset boundary.

> *"The cascade runs campaign → dataset → responses, never upward. Labels,
> confidences, and corrections are columns on the response rows, so they go
> with them. There is no way for this to reach a campaign or a sibling."*

### Checks

| # | Check | Steps | Expected |
| - | ----- | ----- | -------- |
| 1 | Opening is safe | Open the dialog, watch the list behind it | Nothing is deleted; the dataset is still there |
| 2 | Cancel | Press **Cancel** | Dialog closes, no request sent, dataset intact |
| 3 | Escape | Reopen, press **Escape** | Same as Cancel |
| 4 | Pending dataset | Import without analysing, delete it | Succeeds — a dataset need not be analysed to be removable |
| 5 | Completed dataset | Analyse, then delete | Succeeds |
| 6 | After a correction | Correct a response, then delete | Succeeds; the correction goes with its row |
| 7 | Navigation | Confirm deletion | Lands on `/surveys?campaign=<id>` — the list this dataset belonged to |
| 8 | Gone from the list | Look at the list | The dataset is absent |
| 9 | Persistence | Reload | Still absent |
| 10 | Direct URL | Visit the deleted dataset's URL | *Survey dataset not found.* with a **Retry** — not a crash |
| 11 | Sibling intact | Open another dataset in the same campaign | Unchanged: same status, counts, and distributions |
| 12 | Campaign intact | Open the campaign | Present, with its segments and Message Studio runs |
| 13 | Audit trail | Open **Activity** | A **Survey dataset deleted** event naming the dataset and its counts, and no response text |
| 14 | Duplicate clicks | Click **Delete dataset** in the dialog three times fast | The button reads *Deleting…* and is disabled; exactly one request is sent |
| 15 | Keyboard | Tab to the trigger, Enter, then Tab round the dialog | Focus starts on **Cancel**, stays trapped, ✕ reachable, Escape closes |
| 16 | Mobile | Repeat at 390 × 844 | Trigger and both dialog buttons visible; no horizontal scrolling |

### Failure behaviour

Stop the backend (`docker compose stop backend`), then confirm a deletion.

**Expected.** The dialog stays open with *The CivicPulse API could not be
reached.*, you remain on the dataset page, and nothing navigates. Start the
backend again and retry from the same dialog — it succeeds.

> *"Navigating on failure would report a success that did not happen. The
> handler only navigates after the request resolves, and rethrows otherwise so
> the dialog can show the error."*

### While an analysis is running

A dataset being analysed cannot be deleted: the API answers `409` with *This
dataset is being analysed and cannot be deleted until that finishes.* Under the
deterministic analyzer this state is too brief to catch by hand — it is covered
by backend tests that hold the row lock deliberately.

> *"Delete and analyse both take `SELECT … FOR UPDATE` on the dataset before
> deciding anything, so whichever commits first wins and the other sees the
> committed outcome — a 404 if the delete won, a 409 if the analysis did."*

### Historical records — do not delete these

Two records cannot be recreated without a paid call or a ~500 MB model
download:

- the RoBERTa datasets on *Fictional Safe Routes to School Initiative — Cedar
  Hollow* (`42688494-…` and `9a11bace-…`);
- the OpenAI Message Studio run `3b7bf7f9-…` on the same campaign.

Nothing in the product protects them yet — the deletion rule lives in one
function (`assert_deletable`), and **Phase 4 is expected to add public-demo
seed protection there**, as one more check rather than a second code path. For
now, treat them as manually protected: delete only datasets you created.

---

## 14. CSV fixture manifest

Regenerate with
`docker compose exec backend python -m app.scripts.generate_qa_fixtures`.
Files are written to `backend/artifacts/manual-qa/` (ignored) and are **not
committed** — the generator is the artefact, and a committed copy could
silently disagree with the code that produced it. `invalid-over-size-limit.csv`
is ~1.4 MB and must never be committed.

| File | Bytes | Responses | Result | Reason / expected fake distribution | Segments |
| ---- | ----: | --------: | ------ | ----------------------------------- | -------- |
| `valid-30-mixed.csv` | 2,908 | 30 | valid | 10 / 10 / 10 — 33.3% each | 4 |
| `valid-200-boundary.csv` | 19,477 | 200 | valid | 67 / 67 / 66 — 33.5 / 33.5 / 33.0% | 4 |
| `valid-response-only.csv` | 764 | 9 | valid | 3 / 3 / 3 — 33.3% each | 0 (no column) |
| `valid-quoted-unicode.csv` | 436 | 5 | valid | 3 / 1 / 1 — 60 / 20 / 20% | 4 |
| `invalid-201-responses.csv` | 19,574 | 201 | **rejected** | *The CSV has more than the 200-response limit.* | — |
| `invalid-missing-response-column.csv` | 493 | — | **rejected** | *The CSV must have a 'response' column.* | — |
| `invalid-zero-responses.csv` | 17 | 0 | **rejected** | *The CSV contains no usable responses.* | — |
| `invalid-over-size-limit.csv` | 1,408,417 | — | **rejected** | *The file is larger than the 1024 KB limit.* | — |
| `invalid-file-type.txt` | 80 | — | **rejected in the browser** | *Choose a .csv file.* | — |

Distributions are positive / neutral / negative. They are produced by running
the real `FakeSentimentAnalyzer`, and every file is validated through the real
`parse_survey_csv`, so the manifest cannot drift from the application.

### 14a. 30 responses — the display boundary

Import `valid-30-mixed.csv` and analyse it.

**Expected.** Distribution 10 / 10 / 10. The review list shows **25** responses
and a **Show 5 more of 30** button; the header still reads *Showing 25 of 30 ·
30 total*. Filtering by a class shows 10 and says so.

**Demonstrates.** A display strategy that never hides the true total.

> *"There is no server-side response pagination — the 200-row ceiling is what
> makes returning them all acceptable. The UI limits what it renders and always
> states the real number."*

### 14b. 200 responses — the maximum

Import `valid-200-boundary.csv` and analyse it.

**Expected.** Accepted. Distribution 67 / 67 / 66. Analysis completes in well
under a second under the fake analyzer. `Show 25 more of 200` pages through.

**Demonstrates.** The documented ceiling is real and exercised, not aspirational.

### 14c. Invalid files

Try each invalid fixture through the import dialog.

**Expected.** `invalid-file-type.txt` is refused in the browser before any
upload. The other three reach the API and come back `422` with the exact
messages above. **Nothing is created** — check the dataset list is unchanged
after each.

**Demonstrates.** All-or-nothing import, and error messages that describe
structure only.

> *"A parser error names a header, a row number, or a limit. It never quotes
> response content — there is a test that plants a canary string and asserts it
> appears in neither the message nor the logs."*

---

## 15. Loading, not-found, and offline behaviour

| Check | Steps | Expected |
| ----- | ----- | -------- |
| Loading | Reload a dataset page and watch | *Loading dataset…*, never invented placeholder data |
| Updating | Correct a response and watch the header | a small *Updating…*, and the page does **not** blank out |
| 404 | Visit `/surveys/datasets/00000000-0000-0000-0000-000000000000` | *Survey dataset not found.* with a **Retry** |
| Unknown route | Visit `/nope` | the app's not-found page, shell intact |
| Offline | `docker compose stop backend`, reload, then `docker compose start backend` and press Retry | *The CivicPulse API could not be reached.*, the header indicator reads **Backend unavailable**, Retry recovers |

**Demonstrates.** Every fetch has a modelled loading, error, and empty state.

> *"Refreshing after a save keeps the previous data on screen — an earlier
> version replaced the whole page with a spinner on every correction and threw
> away your scroll position."*

Remember to `docker compose start backend` before continuing.

---

## 16. Responsive and keyboard checks

**Widths.** 1440 × 900, 1024 × 768, 390 × 844. On each, visit `/surveys` and a
completed dataset.

**Expected.** No horizontal page scrolling at any width. At 390 px the review is
stacked cards, and the analytics still show distributions — not just a header.
At 1024 px the metric cards are two across, not four squeezed.

**Keyboard only** (no mouse) on the import dialog:

1. Tab to **Import CSV**, press Enter.
2. The cursor is already in **Dataset name** — type a multi-word name.
3. Tab through: file input → Cancel → Import responses → ✕ → wraps back.
4. Press Escape.

**Expected.** Focus stays inside the dialog while tabbing, the ✕ is reachable
but never steals focus, Escape closes, and focus returns to **Import CSV**.

**Demonstrates.** A focus trap that works without hijacking typing.

> *"The trap is a keydown handler over the dialog's focusable elements. Initial
> focus goes to the first control in the dialog body, not the header's close
> button — opening a form focused on 'Close' means the space bar dismisses it."*

---

## 17. Privacy checks

| Check | How | Expected |
| ----- | --- | -------- |
| No response text in activity | Import, analyse, correct — then open **Activity** | events name the dataset and counts; **no response text** |
| No response text in logs | `docker compose logs backend --tail 200` | no response content |
| No respondent identity | Inspect a dataset payload: `curl -sS localhost:8000/api/v1/survey-datasets/<id> \| head -c 400` | no respondent id, hash, IP, or session |
| No hosted analyzer | `curl -sS localhost:8000/api/v1/survey/config` | provider is one of `disabled`/`fake`/`huggingface` — never OpenAI |
| No key exposure | `curl -sS localhost:8000/api/v1/message-studio/config` | no key, no prefix, no length |

**Demonstrates.** Privacy enforced structurally, not by convention.

> *"A response belongs to a dataset and to nobody. There is no pseudonymous id
> either, because that would still let you link one person's answers across
> datasets. A test enumerates both tables' columns and fails on anything that
> reads as personal data."*

---

## 18. Finish: restore and verify

```bash
curl -sS localhost:8000/api/v1/message-studio/config | grep -o '"provider":"[a-z]*"'   # fake
curl -sS localhost:8000/api/v1/survey/config        | grep -o '"provider":"[a-z]*"'   # fake
docker compose exec backend alembic heads    # exactly one
docker compose ps                            # three services, healthy
git status --short                           # clean
```

Optionally remove datasets created during the pass by deleting the campaign
that owns them — deletion cascades. **Do not delete** the *Fictional Safe Routes
to School Initiative — Cedar Hollow* campaign: it owns the historical RoBERTa
datasets and the historical OpenAI run, and neither can be recreated without a
paid call or a model download.

---

---

## 19. Public-demo mode

Everything above runs in ordinary local development. This section covers the
deployment configuration, which behaves differently on purpose.

### 19.1 Start an isolated public-demo stack

Never use the development database for this — it holds the historical RoBERTa
datasets and the historical OpenAI run.

```bash
docker compose -f docker-compose.prod-test.yml up -d --build
docker compose -f docker-compose.prod-test.yml exec backend alembic upgrade head
docker compose -f docker-compose.prod-test.yml exec backend python -m app.scripts.seed_public_demo
```

Frontend `http://localhost:8098`, API `http://localhost:8099`, PostgreSQL on
5599 — none of which collide with development.

**Verify before testing anything else:**

```bash
curl -sS localhost:8099/ready                                       # 200
curl -sS localhost:8099/health          | grep -o '"public_demo_mode":[a-z]*'   # true
curl -sS localhost:8099/api/v1/message-studio/config | grep -o '"provider":"[a-z]*"'  # fake
curl -sS localhost:8099/api/v1/survey/config        | grep -o '"provider":"[a-z]*"'  # fake
```

> Every AI result in this mode is **deterministic demo output**. It is not
> OpenAI, not BERT, not RoBERTa, and not Hugging Face inference. The message
> provider is a fixed template generator and the analyzer is keyword matching
> with a SHA-256 fallback. Nothing here calls a hosted service or loads a model.

**Fail-closed check.** Set `LLM_PROVIDER=openai` in the compose file and
restart the backend: it must **refuse to start**, logging
*Refusing to start in public demo mode: LLM_PROVIDER must be 'fake'*. Put it
back afterwards.

### 19.2 The synthetic demo notice

Every screen carries a banner: *Synthetic demo. All data is fictional, and
every AI result you see is deterministic demo output — no hosted model is
called. The showcase campaign is read-only; create your own to try everything.*

It must be absent in ordinary local development.

### 19.3 The protected showcase

Open **Campaigns** → *Fictional Riverside Crossing Safety Initiative*. Every
check below should hold, and every screen should remain fully readable.

| Screen | Expected |
| ------ | -------- |
| Campaign detail | **Showcase · read-only** chip; no Edit, no Delete, no Add segment; segments readable with no per-card edit/remove |
| Message Studio | *Generating messages is unavailable.* with the explanation; no Generate button |
| Run trace | Trace, critique, and claim check fully readable; *Reviewing these variants is unavailable.*; no Approve/Reject/Edit |
| Survey workspace | *Importing is unavailable.*; no Import CSV; dataset list readable |
| Dataset detail | Analytics and both distributions readable; filters work; *Editing this dataset is unavailable.*; no Delete dataset, no correction buttons, no Clear correction |
| Activity | Fully readable |

**Demonstrates.** Protection is set once on the campaign — the root of the
aggregate — so everything beneath inherits it.

> *"The UI hides these controls as a courtesy. The rule lives in one service
> function, so a direct API call is refused whether or not the button existed."*

### 19.4 Direct API mutation — the check that actually matters

With the showcase id in `$C`:

```bash
curl -sS -o /dev/null -w 'update  %{http_code}\n' -X PATCH localhost:8099/api/v1/campaigns/$C \
  -H 'Content-Type: application/json' -d '{"title":"renamed"}'
curl -sS -o /dev/null -w 'delete  %{http_code}\n' -X DELETE localhost:8099/api/v1/campaigns/$C
```

Both **403**, with *This is the read-only showcase campaign.* The same applies
to segment create/update/delete, message generation and retry, variant
approve/reject/edit, survey import, analysis, correction, correction clearing,
and dataset deletion.

### 19.5 The visitor workflow

Create your own campaign and confirm every control is back: Edit, Delete, Add
segment, Generate, Import CSV, corrections, and Delete dataset. Run the full
survey flow — import, analyse, correct, clear, delete — and confirm the
showcase is untouched afterwards.

A visitor campaign is marked `visitor` at creation. Confirm with:

```bash
curl -sS "localhost:8099/api/v1/campaigns?limit=100" | grep -o '"protection":"[a-z]*"' | sort | uniq -c
```

Expect `showcase` × 1 and `visitor` × however many you made.

### 19.6 Quotas and rate limits

The compose harness raises the limits so a repeated E2E suite is not
throttled. To see the real behaviour, set
`PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=5`, restart the backend, and make six
mutations: the sixth returns **429** with a `Retry-After` header, while `GET`
requests keep returning 200. The exact boundary is covered deterministically
in `backend/tests/test_rate_limit_middleware.py`.

The stored-data quota refuses campaign creation once
`PUBLIC_DEMO_MAX_VISITOR_CAMPAIGNS` visitor campaigns exist. Showcase and
ordinary records never consume it.

### 19.7 Cleanup

```bash
docker compose -f docker-compose.prod-test.yml exec backend \
  python -m app.scripts.cleanup_public_demo                      # dry run
docker compose -f docker-compose.prod-test.yml exec backend \
  python -m app.scripts.cleanup_public_demo --older-than 0 --confirm
```

The dry run reports and deletes nothing. After the confirmed run, **the
showcase must still be there** — cleanup is scoped positively to `visitor`
rows, so showcase and ordinary records are out of reach by construction.

### 19.8 Automated checks

```bash
scripts/smoke_deployed.sh --frontend http://localhost:8098 --backend http://localhost:8099
cd frontend && npm run test:e2e:public-demo
```

26 smoke assertions and 5 browser workflows, covering desktop and 390×844.

### 19.9 Shut down safely

```bash
docker compose -f docker-compose.prod-test.yml down -v
docker compose ps                       # development stack still healthy
```

`-v` removes only `civicpulse_prodtest_pgdata`. The development volume has a
different name and is never touched.

**Finally, confirm the development database is intact:**

```bash
docker compose exec postgres psql -U civicpulse -d civicpulse -tA -c \
  "SELECT count(*) FROM survey_datasets WHERE analyzer_provider='huggingface';
   SELECT count(*) FROM message_runs WHERE provider='openai';"
```

Expect **2** and **1** — the historical records, unchanged.

## What this pass does not prove

- Not model accuracy. Six or thirty synthetic sentences demonstrate a pipeline.
- Not load or concurrency behaviour beyond the single-row lock exercised by the
  409 path.
- Not security testing. There is no authentication in the product yet.
- Not the real transformer, unless you deliberately switch
  `SURVEY_ANALYZER_PROVIDER=huggingface` — which downloads ~500 MB on first use.
  The one validated run is recorded in
  [SURVEY_INTELLIGENCE.md §9](SURVEY_INTELLIGENCE.md).
