"""Add the ``survey_dataset.deleted`` activity event type.

Deleting a survey dataset is a destructive, committed mutation, and every other
one in this project records an activity event (``campaign.deleted``,
``audience_segment.deleted``). Without this value the feed would keep showing
"imported" and "analysis completed" for a dataset that no longer exists, with
nothing recording its removal — a misleading audit trail rather than an
incomplete one.

Hand-written, like every migration here. The value is added inside
``autocommit_block()`` because PostgreSQL cannot run ``ALTER TYPE ... ADD
VALUE`` inside a transaction that later uses the new value.

**Downgrade is destructive for deletion events.** PostgreSQL has no ``DROP
VALUE``, so removing the value means recreating the type, which is only
possible once no row uses it. ``downgrade()`` therefore deletes the
``activity_events`` rows that record a dataset deletion — and only those.

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2026-08-10
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "e5f6a7b8c9d0"
down_revision: str | None = "d4e5f6a7b8c9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NEW_EVENT_TYPE = "survey_dataset.deleted"

# The full set the type must hold *after* a downgrade — i.e. everything except
# the value this revision adds. Written out rather than derived from the
# application enum, so a later code change cannot retroactively alter what this
# downgrade produces.
_EVENT_TYPES_BEFORE = (
    "campaign.created",
    "campaign.updated",
    "campaign.status_changed",
    "campaign.deleted",
    "audience_segment.created",
    "audience_segment.updated",
    "audience_segment.deleted",
    "message_run.created",
    "message_run.completed",
    "message_run.failed",
    "message_variant.approved",
    "message_variant.rejected",
    "message_variant.edited",
    "survey_dataset.imported",
    "survey_dataset.analysis_succeeded",
    "survey_dataset.analysis_failed",
    "survey_response.corrected",
)


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute(f"ALTER TYPE activity_event_type ADD VALUE IF NOT EXISTS '{_NEW_EVENT_TYPE}'")


def downgrade() -> None:
    # Only the rows that use the value being removed. Campaign, segment,
    # Message Studio, and every other survey event is untouched.
    op.execute(f"DELETE FROM activity_events WHERE event_type = '{_NEW_EVENT_TYPE}'")

    values = ", ".join(f"'{value}'" for value in _EVENT_TYPES_BEFORE)
    op.execute("ALTER TYPE activity_event_type RENAME TO activity_event_type_old")
    op.execute(f"CREATE TYPE activity_event_type AS ENUM ({values})")
    op.execute(
        "ALTER TABLE activity_events "
        "ALTER COLUMN event_type TYPE activity_event_type "
        "USING event_type::text::activity_event_type"
    )
    op.execute("DROP TYPE activity_event_type_old")
