# Survey Intelligence

How CivicPulse turns a CSV of synthetic survey responses into sentiment
results a reviewer can inspect and correct.

Product-story item 5. Phase 3A built the persistence, API, and analysis;
Phase 3B built the workspace on top of it at `/surveys`. Everything below is
reachable through both the UI and the REST API, and is covered by tests.

> Every response in this feature is synthetic. Nothing here accepts, stores, or
> analyses real survey data, and no column identifies a respondent.

---

## 1. What it does

```
CSV upload ──▶ validate ──▶ persist as `pending`
                                  │
                                  ▼
                         POST /analyze  ──▶  local BERT-family model
                                  │              (or the fake analyzer)
                                  ▼
                    labels + confidences persisted, `succeeded`
                                  │
                                  ▼
                   aggregates  ◀──┴──▶  optional human correction
```

Three sentiment labels: **positive**, **neutral**, **negative**. Nothing else
is inferred — no topics, no summaries, no predictions, no scoring of people.

## 2. The two analyzers

Selected with `SURVEY_ANALYZER_PROVIDER`. There is no third option, and in
particular **no hosted-model option**: survey text never leaves the machine.

| Provider      | What runs                                                     | Use |
| ------------- | ------------------------------------------------------------- | --- |
| `disabled`    | nothing; `/analyze` returns `503`                              | the default a fresh clone gets |
| `fake`        | `FakeSentimentAnalyzer` — keyword cues, SHA-256 fallback       | tests, demos, offline work |
| `huggingface` | `cardiffnlp/twitter-roberta-base-sentiment-latest` on local CPU | the real thing |

**The fake analyzer is not BERT and never claims to be.** It matches a small
set of cue words and, failing that, derives a stable label from a SHA-256
digest of the text. SHA-256 rather than Python's `hash()`, which is salted per
process and would produce different demo output on every restart. `/survey/config`
reports `is_deterministic_demo: true` for it and leaves `model` empty, so no
surface can imply a model ran when one did not.

**The Hugging Face analyzer is a real transformer.** RoBERTa is a BERT-family
architecture; the model is downloaded on first use (~500 MB, cached in the
`civicpulse_hf_cache` volume) and runs on CPU through `transformers`. It is
loaded lazily on the first `classify` call, never at import or startup, so
`/ready` never depends on a model download.

### What the model is not

It is a general-purpose three-class sentiment classifier trained on short
social-media text. It was **not** trained on civic surveys, on this project's
data, or for any CivicPulse-specific task. Its confidence is the model's own
probability — a measure of how decisively it picked a class, not of whether the
class is right. That is exactly why human correction is part of the feature
rather than an afterthought.

## 3. CSV contract

| Rule | Value |
| ---- | ----- |
| Required column | `response` |
| Optional column | `segment` |
| Header matching | case- and whitespace-insensitive; a duplicate `response` or `segment` column is rejected |
| Encoding | UTF-8, with or without BOM |
| File size | ≤ 1 MiB |
| Rows | 1–200 |
| Response length | 1–2000 characters |
| Segment length | ≤ 120 characters |

Rejections are all-or-nothing: a file with one bad row imports nothing, so a
dataset's row count always means what it says.

Three details that are easy to get wrong:

- **A wholly empty line is trailing newline noise and is skipped. A
  whitespace-only line is a row, and is rejected.** Silently dropping it would
  change every downstream count without telling anyone.
- **Duplicate response text is allowed.** Two synthetic respondents may
  legitimately answer identically; deduplicating would distort the aggregates.
- **Leading `= + - @` are prefixed with `'` on the way in.** Stored verbatim as
  data otherwise, but neutralised so a future CSV export cannot become a
  spreadsheet-injection vector. Nothing in CivicPulse ever evaluates them.

Parser errors describe *structure only* — a header, a row number, a limit.
They never quote response content, and a test pins that.

## 4. States

| Dataset status | Meaning |
| -------------- | ------- |
| `pending`      | imported and validated, not yet analysed |
| `running`      | analysis in progress |
| `succeeded`    | every response carries a model label |
| `failed`       | analysis failed; **no** partial labels remain |

`succeeded` is impossible without analyzer provenance and a finish time — a
CHECK constraint enforces it, so the database cannot hold a result that claims
success without recording what produced it.

Import and analysis are separate calls on purpose: a classifier failure must
never cost a validated upload, and a failed dataset can be re-analysed without
re-uploading.

## 5. Transaction boundaries

The same arrangement as the Message Studio, for the same reason:

1. a short write transaction imports the dataset as `pending` and commits;
2. `_begin_analysis` takes `SELECT … FOR UPDATE`, checks eligibility, sets
   `running`, and **commits** — so the state is visible to other requests and
   the lock is released before the slow part;
3. classification runs with **no transaction open**;
4. a second short write transaction persists every label and the terminal
   state together, or a sanitized failure with nothing partial.

`app.survey` never receives a database session, so step 3 cannot regress into
holding one open across model inference.

A second analyze request is refused with `409` — with different text for
`running` ("currently being analysed") than for `succeeded` ("import it again
to re-run"), because one resolves itself and the other does not. A succeeded
dataset is never silently re-analysed: the stored labels are what a reviewer
has been correcting, and replacing them would discard that work.

## 6. Human correction

A correction is stored in `human_sentiment`, **beside** the model's label, never
over it. `model_sentiment` and `model_confidence` are immutable after analysis.

That gives two aggregates, both real:

- `model_distribution` — what the classifier said.
- `effective_distribution` — what the reviewer would stand behind
  (`human_sentiment or model_sentiment`).

Clearing a correction restores the model's label as effective. Correcting a row
to the label it already has is a no-op and emits no activity event.

## 7. API

| Method | Path | Purpose |
| ------ | ---- | ------- |
| `GET`  | `/api/v1/survey/config` | analyzer availability and limits |
| `GET`  | `/api/v1/campaigns/{id}/survey-datasets` | a campaign's datasets |
| `POST` | `/api/v1/campaigns/{id}/survey-datasets` | import a CSV (multipart) |
| `GET`  | `/api/v1/survey-datasets/{id}` | dataset with aggregates and rows |
| `GET`  | `/api/v1/survey-datasets/{id}/responses` | rows, optionally filtered by sentiment |
| `POST` | `/api/v1/survey-datasets/{id}/analyze` | classify the dataset |
| `PUT`  | `/api/v1/survey-datasets/{id}/responses/{rid}/sentiment` | correct a label |
| `DELETE` | `/api/v1/survey-datasets/{id}/responses/{rid}/sentiment` | clear a correction |

`GET` requests never write. There is no dataset `DELETE`: removing a campaign
cascades, and nothing else should erase an analysed dataset out from under the
activity log.

## 8. Privacy

- **No respondent identity exists anywhere.** No respondent id, no pseudonymous
  hash, no IP, no session — not even a linking key, which would still permit
  joining one person's answers across datasets. A response belongs to a
  dataset, full stop. A test enumerates the columns of both tables and fails on
  anything that looks otherwise.
- **Response text never reaches an activity description or a log line.** Events
  record counts, row numbers, and the dataset name. Analyzer failures log the
  upstream exception's *class name* only — loader and tokenizer errors
  routinely embed the offending input text.
- **Survey analysis cannot reach OpenAI.** The analyzer enum has three values
  and none of them is a hosted provider, so no configuration routes survey text
  to a paid API. A structural test asserts that no module under `app/survey`
  imports `langchain` or `openai`.

## 9. The local transformer smoke test

Run once by hand on 2026-08-09, on the six synthetic responses in
[§9.1](#91-the-dataset), against `SURVEY_ANALYZER_PROVIDER=huggingface` through
the real HTTP endpoints — not a script that calls the analyzer directly.

| | |
| --- | --- |
| Model | `cardiffnlp/twitter-roberta-base-sentiment-latest` |
| Device | CPU (`device=-1`), aarch64 container |
| Responses | 6 |
| First run, including one-time model download | 28,794 ms |
| Second run, model cached on disk | 1,110 ms |
| Mean model confidence | 0.9424 |
| Result | `succeeded`, 6/6 labelled, aggregates equal to a row-level recount |

### 9.1 The dataset

| Row | Text (abridged) | Model label | Confidence |
| --- | --------------- | ----------- | ---------- |
| 1 | "The new crossing guards have made the morning walk so much safer…" | positive | 0.9720 |
| 2 | "I love the painted crosswalks — the whole street feels calmer…" | positive | 0.9671 |
| 3 | "The meeting is scheduled for Tuesday at the community centre." | neutral | 0.9389 |
| 4 | "I read the proposal and noted the timeline listed on page four." | neutral | 0.9163 |
| 5 | "The construction detours have been a nightmare and nobody warned us…" | negative | 0.9303 |
| 6 | "Honestly this whole process has been frustrating and poorly communicated." | negative | 0.9300 |

Two positive, two neutral, two negative — 33.3% each, matching an independent
count over the persisted rows. Re-running on a second dataset with identical
text produced identical labels.

A correction of row 4 to `negative` left `model_sentiment = neutral` and
`model_confidence = 0.916347` untouched, moved `effective_distribution` to
2 / 1 / 3, and did not move `model_distribution` at all.

The repository was then returned to `SURVEY_ANALYZER_PROVIDER=fake`. The
transformer-analysed dataset remains readable with its real provenance
(`huggingface`, the model id, `analysis_version: v1`) — switching the analyzer
off does not rewrite history. `LLM_PROVIDER` stayed `fake` throughout and the
Message Studio run count did not change.

## 10. The workspace

Two routes, matching the Message Studio's shape — one canonical surface with
the campaign in the query string, plus a deep-linkable detail page:

| Route | Purpose |
| ----- | ------- |
| `/surveys` | analyzer status, campaign selector, dataset list, CSV import |
| `/surveys?campaign=<id>` | the same, scoped to one campaign (linked from campaign detail) |
| `/surveys/datasets/:datasetId` | provenance, distributions, response review |

Campaign detail carries a **Survey Intelligence** action beside **Open Message
Studio**, so a campaign reaches its own datasets without manual navigation.

### What the UI is careful about

- **A dataset's stored provenance wins.** The badge in the workspace header
  describes the analyzer the *next* run would use; each dataset card and detail
  page reports the analyzer that actually produced *that* result, read from its
  own columns. Switching the runtime back to `fake` leaves a
  transformer-analysed dataset still labelled "Local transformer · RoBERTa".
- **Actions follow state.** Pending offers *Analyze responses*; running offers
  nothing and says why (a second POST is a `409`); succeeded offers nothing at
  all, because re-analysing would discard reviewer corrections; failed offers an
  explicit *Retry analysis*. There is no automatic analysis after import and no
  automatic retry after a failure.
- **Nothing is computed in the browser.** Counts, percentages, and the mean
  confidence all come from the API. A percentage recomputed client-side could
  disagree with the server over rounding, and nothing would say which was right.
- **The two distributions are shown together**, with a sentence explaining why
  they differ. A correction never visually replaces the model's label: the model
  slot stays populated, with its confidence, next to the reviewer's.
- **Status is text and icon, never colour alone.** The distribution bar is
  `aria-hidden` with a full-sentence text equivalent, since a segmented bar is
  unreadable to a screen reader either way.
- **Response text goes nowhere else.** It is not logged, not put in storage, and
  not sent anywhere but the API that already holds it.

At 390 px the review becomes stacked cards rather than a scrolling table — the
response text is the widest content on the page, and a table would force
horizontal scrolling to read the thing being judged. Verified free of horizontal
overflow from 360 px to 1440 px.

## 11. Running it

Off by default. Nothing downloads until you ask for it.

```bash
# Deterministic demo analyzer — no model, no download, no network.
SURVEY_ANALYZER_PROVIDER=fake docker compose up -d backend

# The real local transformer. First analysis downloads ~500 MB into the
# civicpulse_hf_cache volume; later runs read it from there.
SURVEY_ANALYZER_PROVIDER=huggingface docker compose up -d backend
```

`torch` is installed from PyTorch's CPU wheel index in the Dockerfile. The
default PyPI wheel drags in the entire CUDA stack — roughly 3.5 GB of
`nvidia-*` and `triton` packages that cannot run in a CPU-only container.

Then, against a campaign id:

```bash
curl -X POST localhost:8000/api/v1/campaigns/$CAMPAIGN/survey-datasets \
  -F "name=Fictional pulse check" -F "file=@responses.csv;type=text/csv"

curl -X POST localhost:8000/api/v1/survey-datasets/$DATASET/analyze
```

## 12. What this is not

- Not a survey platform. There is no form builder, no distribution, no
  respondent tracking.
- Not a measure of public opinion. Six or two hundred synthetic sentences are a
  demonstration of a pipeline, not evidence about a population.
- Not topic modelling, clustering, or summarisation. Those are later phases.
- Not fine-tuned. It is a stock public model applied off the shelf, and its
  errors are the errors of a stock public model.
- Not re-validated in Phase 3B. The real transformer ran once, in Phase 3A
  (§9); Phase 3B was built and tested entirely against the deterministic
  analyzer, and no Hugging Face inference was performed during it.

## 13. Screenshots

Captured from the running application at the stated viewports. All state was
produced through the real UI and API — no DOM or database was edited to stage
them.

| Screenshot | What it shows |
| ---------- | ------------- |
| [survey-workspace-1440x900.png](screenshots/survey-workspace-1440x900.png) | campaign selector, analyzer badge, dataset list, import action |
| [survey-import-1440x900.png](screenshots/survey-import-1440x900.png) | the import dialog with every constraint stated |
| [survey-dataset-dashboard-1440x900.png](screenshots/survey-dataset-dashboard-1440x900.png) | provenance, summary metrics, and both distributions |
| [survey-model-vs-effective-1440x900.png](screenshots/survey-model-vs-effective-1440x900.png) | model versus effective, with the reason they differ |
| [survey-response-review-1440x900.png](screenshots/survey-response-review-1440x900.png) | a correction with the model's own result preserved |
| [survey-dataset-1024x768.png](screenshots/survey-dataset-1024x768.png) | the tablet transition |
| [survey-dataset-mobile-390x844.png](screenshots/survey-dataset-mobile-390x844.png) | mobile analytics |
| [survey-response-mobile-390x844.png](screenshots/survey-response-mobile-390x844.png) | mobile response-review card |

The synthetic CSV used by the end-to-end workflow is
[frontend/e2e/fixtures/synthetic-survey-responses.csv](../frontend/e2e/fixtures/synthetic-survey-responses.csv).
Each row carries an explicit cue word from the fake analyzer's own lists, so
the expected labels follow the documented rule rather than its SHA-256
fallback.

## 14. Known limitations

- **No server-side response pagination.** The detail endpoint returns every
  response, and the UI renders 25 at a time behind a "Show more" control while
  always stating the true total. At the 200-response ceiling that is one
  payload of a few hundred KB — acceptable now, and the reason the ceiling
  exists.
- **No live progress.** Analysis is a synchronous request; the UI shows a
  pending action and then the terminal result. There is no stage-by-stage
  stream, and nothing pretends otherwise.
- **`running` is transient in practice.** Because analysis is synchronous, a
  dataset is only observably `running` if a second client looks during the
  call. The state and its `409` are real and tested; they are simply rarely
  seen.
- **No re-analysis of a succeeded dataset.** Deliberate — it would discard
  corrections — but it does mean comparing two analyzers requires importing the
  file twice.
- **The dataset list carries no correction count.** `SurveyDatasetSummary` does
  not include one, and the UI does not invent it; the count appears on the
  detail page, which does.
