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
