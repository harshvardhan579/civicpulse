"""extend activity enums for message studio

Adds the six Phase 2 event types and two entity types to the **existing**
``activity_event_type`` and ``activity_entity_type`` enums.

Two PostgreSQL facts shape this revision, and both are why it is separate from
0003 rather than folded into it:

1. ``ALTER TYPE ... ADD VALUE`` cannot be used in the same transaction that
   later references the new value. Alembic wraps a migration in a transaction,
   so the additions run inside ``autocommit_block()``.
2. PostgreSQL has **no ``DROP VALUE``**. A downgrade therefore cannot simply
   remove the additions; it must recreate each type without them.

**Downgrade is destructive by necessity.** A value cannot be removed from an
enum while any row still uses it, so ``downgrade()`` first DELETEs the
``activity_events`` rows that use a Phase 2 value. That is a deliberate, narrow
deletion — it removes only Message Studio activity history, never a campaign or
audience-segment event — but it is real data loss and must not be run against a
database whose activity history matters. It exists so a throwaway database can
round-trip base → head → base → head.

Revision ID: b2c3d4e5f6a7
Revises: a1b2c3d4e5f6
Create Date: 2026-08-09

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b2c3d4e5f6a7"
down_revision: str | None = "a1b2c3d4e5f6"
branch_labels: Sequence[str] | str | None = None
depends_on: Sequence[str] | str | None = None

_NEW_EVENT_TYPES = (
    "message_run.created",
    "message_run.completed",
    "message_run.failed",
    "message_variant.approved",
    "message_variant.rejected",
    "message_variant.edited",
)
_NEW_ENTITY_TYPES = ("message_run", "message_variant")

# The Phase 1 vocabularies, restated so downgrade() can rebuild each type
# exactly as revision 0001 created it.
_PHASE_1_EVENT_TYPES = (
    "campaign.created",
    "campaign.updated",
    "campaign.status_changed",
    "campaign.deleted",
    "audience_segment.created",
    "audience_segment.updated",
    "audience_segment.deleted",
)
_PHASE_1_ENTITY_TYPES = ("campaign", "audience_segment")


def _quoted(values: Sequence[str]) -> str:
    return ", ".join(f"'{value}'" for value in values)


def upgrade() -> None:
    # autocommit_block(): each ADD VALUE commits on its own, so a later
    # statement (here or in a subsequent migration) may reference it.
    # IF NOT EXISTS keeps the revision safe to re-run after a partial failure,
    # which matters precisely because these statements are not transactional.
    with op.get_context().autocommit_block():
        for value in _NEW_EVENT_TYPES:
            op.execute(f"ALTER TYPE activity_event_type ADD VALUE IF NOT EXISTS '{value}'")
        for value in _NEW_ENTITY_TYPES:
            op.execute(f"ALTER TYPE activity_entity_type ADD VALUE IF NOT EXISTS '{value}'")


def downgrade() -> None:
    # Narrow, deliberate deletion: only activity rows that use a Phase 2 value.
    # Campaign and audience-segment history is untouched. Without this, the
    # ALTER COLUMN below fails on the first row holding a removed value.
    op.execute(
        sa.text(
            "DELETE FROM activity_events "
            f"WHERE event_type::text IN ({_quoted(_NEW_EVENT_TYPES)}) "
            f"   OR entity_type::text IN ({_quoted(_NEW_ENTITY_TYPES)})"
        )
    )

    # Recreate each type without the Phase 2 values. Neither column carries a
    # server_default, so no default has to be dropped and restored around the
    # cast.
    op.execute(f"CREATE TYPE activity_event_type__old AS ENUM ({_quoted(_PHASE_1_EVENT_TYPES)})")
    op.execute(
        "ALTER TABLE activity_events ALTER COLUMN event_type "
        "TYPE activity_event_type__old USING event_type::text::activity_event_type__old"
    )
    op.execute("DROP TYPE activity_event_type")
    op.execute("ALTER TYPE activity_event_type__old RENAME TO activity_event_type")

    op.execute(f"CREATE TYPE activity_entity_type__old AS ENUM ({_quoted(_PHASE_1_ENTITY_TYPES)})")
    op.execute(
        "ALTER TABLE activity_events ALTER COLUMN entity_type "
        "TYPE activity_entity_type__old USING entity_type::text::activity_entity_type__old"
    )
    op.execute("DROP TYPE activity_entity_type")
    op.execute("ALTER TYPE activity_entity_type__old RENAME TO activity_entity_type")
