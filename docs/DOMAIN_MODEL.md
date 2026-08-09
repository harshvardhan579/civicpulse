# Domain model

The Phase 1 persistent domain: fictional campaign briefs, the synthetic
audience segments they account for, and an immutable log of what changed.
Every row in these tables is synthetic — see [Scope and safety](../CLAUDE.md#scope-and-safety).

## Entities

### Campaign

A fictional, nonpartisan campaign brief. `title`, `issue_area`, and
`jurisdiction` identify it; `objective`, `background`, and `proposed_action`
are the brief's narrative content; `key_facts` and `guardrails` are short
supporting lists.

| Column            | Type                          | Notes                                    |
| ----------------- | ------------------------------ | ----------------------------------------- |
| `id`               | `uuid`                         | Primary key.                              |
| `title`             | `varchar(140)`                 | 3–140 chars.                              |
| `issue_area`        | `varchar(100)`                 | 2–100 chars.                              |
| `jurisdiction`      | `varchar(140)`                 | 2–140 chars.                              |
| `objective`         | `varchar(800)`                 | 10–800 chars.                             |
| `background`        | `varchar(3000)`                | 20–3000 chars.                            |
| `proposed_action`   | `varchar(3000)`                | 20–3000 chars.                            |
| `key_facts`         | `jsonb`                        | List of strings, ≤10 items, deduplicated. |
| `guardrails`        | `jsonb`                        | List of strings, ≤10 items, deduplicated. |
| `status`            | `campaign_status` enum         | `draft` \| `ready` \| `archived`.         |
| `is_synthetic`      | `boolean`                      | Always `true`; never client-settable.     |
| `created_at`        | `timestamptz`                  | Set once, via `clock_timestamp()`.        |
| `updated_at`        | `timestamptz`                  | Refreshed on every update.                |

Indexes: `status`, `updated_at` (the list/overview default sort).

### AudienceSegment

A synthetic perspective, role, or concern a campaign should account for —
never a real or identifiable person. Deliberately has no field for
demographics, party affiliation, or any other sensitive trait.

| Column               | Type                    | Notes                                              |
| --------------------- | ------------------------ | --------------------------------------------------- |
| `id`                    | `uuid`                   | Primary key.                                        |
| `campaign_id`           | `uuid`                   | FK → `campaign.id`, `ON DELETE CASCADE`.            |
| `name`                  | `varchar(120)`           | 3–120 chars. Unique per campaign, case-insensitive. |
| `perspective`           | `varchar(1000)`          | 10–1000 chars.                                      |
| `priorities`            | `jsonb`                  | List of strings, ≤8 items, deduplicated.            |
| `concerns`              | `jsonb`                  | List of strings, ≤8 items, deduplicated.            |
| `information_needs`     | `jsonb`                  | List of strings, ≤8 items, deduplicated.            |
| `is_synthetic`          | `boolean`                | Always `true`; never client-settable.               |
| `created_at`            | `timestamptz`            |                                                      |
| `updated_at`            | `timestamptz`            |                                                      |

Indexes: `campaign_id`; a **functional unique index** on
`(campaign_id, lower(name))` enforces case-insensitive name uniqueness within
a campaign at the database level, backed by an application-level pre-check
that returns a clean `409` before the constraint would fire. Renaming a
segment to a different capitalization of its own current name is explicitly
allowed — the uniqueness check is skipped in that one case.

### ActivityEvent

An append-only record of one successful, validated mutation. There is no
write schema and no API method to create, edit, or delete an event directly —
the only insertion point in the codebase is
`app.services.activity.record_event`, called by the campaign and segment
services after a change is already committed. A failed or no-op mutation
(nothing actually changed) never produces an event.

| Column          | Type                       | Notes                                                    |
| ---------------- | --------------------------- | ---------------------------------------------------------- |
| `id`               | `uuid`                      | Primary key.                                               |
| `campaign_id`      | `uuid`, nullable            | FK → `campaign.id`, `ON DELETE SET NULL`.                  |
| `event_type`       | `activity_event_type` enum  | See below.                                                  |
| `entity_type`      | `entity_type` enum          | `campaign` \| `audience_segment`.                           |
| `entity_id`        | `uuid`                      | The affected row's id — **not** a foreign key (see below). |
| `title`            | `varchar(200)`              | Short, human-readable (e.g. "Campaign updated").            |
| `description`      | `varchar(500)`              | One sentence, names the entity by its title/name text.      |
| `created_at`       | `timestamptz`               | Set once, via `clock_timestamp()`.                          |

Indexes: `created_at` (feed order), `campaign_id` (per-campaign filtering).

`event_type` values: `campaign.created`, `campaign.updated`,
`campaign.status_changed`, `campaign.deleted`, `audience_segment.created`,
`audience_segment.updated`, `audience_segment.deleted`. A single `PATCH` can
emit two events at once — a content change and a status change are tracked
independently — and emits none if the payload matches what's already stored.

**Why `entity_id` is not a foreign key.** An event must remain readable after
the row it describes is gone (a deleted campaign's `campaign.deleted` event,
or a segment removed from a campaign that still exists). `entity_id` is
therefore a plain UUID value, and `description` embeds the entity's
title/name as text at the moment of the event, so the event stays
understandable even once `entity_id` no longer resolves to anything.
`campaign_id` *is* a real, enforced foreign key — `ON DELETE SET NULL` keeps
the deletion event itself intact rather than cascading it away, which would
erase the only record that the deletion happened.

## Relationships

```mermaid
erDiagram
    CAMPAIGN ||--o{ AUDIENCE_SEGMENT : "has"
    CAMPAIGN |o--o{ ACTIVITY_EVENT : "generates"

    CAMPAIGN {
        uuid id PK
        varchar_140 title
        varchar_100 issue_area
        varchar_140 jurisdiction
        varchar_800 objective
        varchar_3000 background
        varchar_3000 proposed_action
        jsonb key_facts
        jsonb guardrails
        enum status
        boolean is_synthetic
        timestamptz created_at
        timestamptz updated_at
    }

    AUDIENCE_SEGMENT {
        uuid id PK
        uuid campaign_id FK
        varchar_120 name
        varchar_1000 perspective
        jsonb priorities
        jsonb concerns
        jsonb information_needs
        boolean is_synthetic
        timestamptz created_at
        timestamptz updated_at
    }

    ACTIVITY_EVENT {
        uuid id PK
        uuid campaign_id FK "nullable, ON DELETE SET NULL"
        enum event_type
        enum entity_type
        uuid entity_id "not a foreign key"
        varchar_200 title
        varchar_500 description
        timestamptz created_at
    }
```

- **Campaign → AudienceSegment**: one-to-many, `ON DELETE CASCADE`. Deleting a
  campaign deletes its segments; each is unreachable independently
  (`get_segment_or_404` returns `404`, not `403`, for a segment scoped to a
  different or now-deleted campaign, so the API never confirms or denies a
  segment's existence outside its own campaign).
- **Campaign → ActivityEvent**: one-to-many, `ON DELETE SET NULL`. A
  campaign's activity survives its own deletion; only the foreign key is
  cleared.

## Audit columns and `clock_timestamp()`

`created_at`/`updated_at` (and `ActivityEvent.created_at`) use Postgres's
`clock_timestamp()` as their `server_default`/`onupdate`, not `now()`.
`now()` is fixed for the duration of a single transaction — multiple inserts
in one request or test (nested segment creation, the seed script) would
otherwise receive byte-identical timestamps, which silently breaks
"most-recently-updated-first" ordering whenever two rows tie and the
UUID tie-break happens to disagree with insertion order. `clock_timestamp()`
reads the wall clock on every call, so rows created in the same transaction
still get distinct, correctly-ordered timestamps.

## Migrations

Two Alembic revisions currently exist, applied automatically by the backend
container's entrypoint (`alembic upgrade head`) before Uvicorn starts:

1. `0001_..._phase_1_campaign_workspace_schema` — creates `campaign`,
   `audience_segment`, `activity_event`, their enums, and all indexes.
2. `0002_..._use_clock_timestamp_for_audit_columns` — switches every audit
   column's `server_default`/`onupdate` from `now()` to `clock_timestamp()`.

Both are reversible (`alembic downgrade`); the first revision's downgrade
also explicitly drops the three Postgres enum types Alembic's autogenerate
creates implicitly but does not clean up on its own.

## Phase 2A entities — AI Message Studio

Two tables. Critique, claim scans, the input snapshot, and provider metadata
are JSONB, each governed by a frozen `*V1` contract validated on write and
dispatched by version on read (see [AI_WORKFLOW.md](AI_WORKFLOW.md)).

### MessageRun

One execution of the `generate → critique → bounded revise` workflow.

| Column | Type | Notes |
| ------ | ---- | ----- |
| `id` | `uuid` | Primary key. |
| `campaign_id` | `uuid` | FK → `campaigns.id`, `ON DELETE CASCADE`. |
| `retry_of_run_id` | `uuid`, nullable | Self-FK, `ON DELETE SET NULL`. |
| `status` | `message_run_status` enum | `running` \| `succeeded` \| `partial` \| `failed`. |
| `channel` | `message_channel` enum | `community_update` \| `flyer_blurb` \| `faq_answer`. |
| `objective` | `message_objective` enum | `explain_proposal` \| `invite_feedback` \| `answer_common_question`. |
| `guidance` | `varchar(500)`, nullable | Tone only; never a source of facts. |
| `variants_per_segment` | `integer` | 1–2. |
| `input_snapshot` | `jsonb` | `InputSnapshotV1` — the persisted **provenance envelope** (model-visible values plus internal campaign/segment ids). The model-visible *projection* is `build_context_block`, which excludes every UUID. |
| `provider_metadata` | `jsonb` | `ProviderMetadataV1`, valid and versioned from creation (`provider_call_count = 0`); absent token counts stay absent. No server default — a bare `{}` declares no version and every read dispatches on one. |
| `provider` / `model` | `varchar` | e.g. `fake` / `deterministic-v1`. |
| `prompt_version` / `schema_version` | `varchar(30)` | Recorded per run. |
| `error_code` / `error_message` | `varchar`, nullable | Closed vocabulary + CivicPulse-authored text. |
| `started_at` / `finished_at` | `timestamptz` | `finished_at` set on any terminal state. |
| `is_synthetic` | `boolean` | Always `true`; never client-settable. |

Constraints: `ck_message_runs_state_consistency` (a terminal state carries a
finish time; only `partial`/`failed` carry an error, and they carry both
halves), `ck_message_runs_variants_per_segment_range`,
`ck_message_runs_segment_count_range` (1–3 segments in the snapshot).
Indexes: `(campaign_id, created_at DESC)` — which also serves lookups by
campaign alone, so no separate `campaign_id` index exists — and a **unique**
index on `retry_of_run_id` (revision 0005), so a run has at most one direct
retry child and attempts form a chain rather than unorderable siblings.
PostgreSQL does not compare NULLs in a unique index, so non-retry runs are
unaffected; the index also serves the `SET NULL` referencing scan.

There is **no `pending` state**: a run is created already `running` in the same
transaction, so no row sits in a state nothing can act on.

### MessageVariant

One generated message and its complete trace.

| Column | Type | Notes |
| ------ | ---- | ----- |
| `id` | `uuid` | Primary key. |
| `run_id` | `uuid` | FK → `message_runs.id`, `ON DELETE CASCADE`. |
| `audience_segment_id` | `uuid`, nullable | FK → `audience_segments.id`, `ON DELETE SET NULL`. |
| `segment_name_snapshot` | `varchar(120)` | Keeps the trace readable after the segment is gone. |
| `variant_index` | `integer` | 1–2, within (run, segment). |
| `workflow_status` | `variant_workflow_status` enum | `generated` \| `critiqued` \| `revised`. |
| `original_text` / `original_rationale` | `text` | Never overwritten. |
| `critique` | `jsonb`, nullable | `CritiqueResultV1`. |
| `revision_requested` / `revision_reason` | `boolean` / `varchar(500)`, nullable | Why a revision did or did not happen. |
| `revised_text` | `text`, nullable | Stored alongside the original, never replacing it. |
| `original_claim_scan` / `revised_claim_scan` | `jsonb` | `ClaimScanResultV1` for each text produced. |
| `review_status` | `variant_review_status` enum | `pending` \| `approved` \| `rejected`. |
| `human_edited_text` | `text`, nullable | A third field; never overwrites either AI stage. |
| `reviewed_at` / `edited_at` | `timestamptz`, nullable | |

`final_text` is **derived, never stored**:
`human_edited_text ?? revised_text ?? original_text`. A stored copy would be a
fourth representation free to drift from the three real ones.

Constraints: `uq_message_variants_run_segment_index` (standard NULLS DISTINCT
— see DECISIONS.md Phase 2A §12), `ck_message_variants_variant_index_range`,
`ck_message_variants_workflow_consistency` (each workflow state pins exactly
which trace columns must and must not be populated — strengthened in revision
0005 to cover `revision_reason` and `revised_claim_scan` as well),
`ck_message_variants_review_consistency`, `ck_message_variants_edit_consistency`.
Indexes: `(run_id, review_status)` and `audience_segment_id`.

There is deliberately **no per-variant `failed` state** — a provider failure is
stage-wide and is recorded once on the run rather than smeared across every
variant it interrupted.

### Relationships

```mermaid
erDiagram
    CAMPAIGN ||--o{ MESSAGE_RUN : "generates for"
    CAMPAIGN ||--o{ AUDIENCE_SEGMENT : "has"
    MESSAGE_RUN ||--o{ MESSAGE_VARIANT : "produces"
    MESSAGE_RUN |o--o| MESSAGE_RUN : "retry_of"
    AUDIENCE_SEGMENT |o--o{ MESSAGE_VARIANT : "written for"
```

- **Campaign → MessageRun**: `ON DELETE CASCADE`. Deleting a campaign removes
  its runs and their variants; activity survives, as in Phase 1.
- **AudienceSegment → MessageVariant**: `ON DELETE SET NULL`. A variant must
  outlive the segment it was written for — the name snapshot is what keeps the
  trace readable, the same reasoning that keeps `ActivityEvent.entity_id` a
  plain UUID rather than a foreign key.
- **MessageRun → MessageRun**: a retry links to its source and never mutates
  it.

### Migrations

Two further Alembic revisions, applied on container start like the rest:

3. `0003_..._message_studio_schema` — both tables, five enum types, all named
   CHECKs and indexes. Its downgrade explicitly drops the enum types, which
   autogenerate omits.
4. `0004_..._extend_activity_enums_for_message_studio` — adds six event types
   and two entity types to the **existing** activity enums, inside an
   `autocommit_block()` because `ALTER TYPE ... ADD VALUE` cannot be used in
   the transaction that references it. PostgreSQL has no `DROP VALUE`, so the
   downgrade deletes only the activity rows using a Phase 2 value and then
   recreates each type without them — destructive by necessity, and documented
   as such in the revision itself.
5. `0005_..._strengthen_message_trace_constraints` — strengthens the variant
   workflow CHECK, makes `retry_of_run_id` unique, and drops the
   `provider_metadata` server default. Touches no Phase 1 table, no enum type,
   and no data.
