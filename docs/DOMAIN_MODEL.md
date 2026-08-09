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
