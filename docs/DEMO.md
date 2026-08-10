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

- **Header** — provider and model, **3 of 3 maximum** provider calls, token
  usage, prompt and schema version, and the campaign title *as it was when the
  run happened* (from the frozen snapshot, not the live row).
- **Bounded AI workflow** — five stages derived from stored data: Generation,
  AI critique, Deterministic claim check, Bounded revision, Human review. It
  states plainly that revision runs **at most once**.
- **Variants**, grouped by synthetic segment, each with three views:
  - **Final** — the current candidate.
  - **AI critique** — all seven dimensions as `strong`/`adequate`/`weak` with
    reasoning. These are labelled *model judgments*, not scores.
  - **Trace** — the original text, the claim check on it, the revision
    decision and *why*, the revised candidate, and the claim check on that.

Open the Trace view of a flagged variant. The claim check names the exact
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
