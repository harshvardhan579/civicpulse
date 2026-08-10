"""survey intelligence schema

Creates ``survey_datasets`` and ``survey_responses``, their two enum types, all
named CHECK constraints and indexes, and extends the **existing** activity
enums with the four Phase 3 event types and two entity types.

Generated with ``alembic revision --autogenerate`` and then hand-corrected in
three places, each a known autogenerate gap:

1. It emitted ``sa.Enum(name='sentiment_label')`` inline on **both** sentiment
   columns, which would issue ``CREATE TYPE`` twice and fail. The types are now
   created once, explicitly, and the columns reference them with
   ``create_type=False``.
2. Its ``downgrade()`` did not drop either new enum type — the same gap Phase 1
   and Phase 2 hit. Explicit drops are at the end of ``downgrade()``.
3. Autogenerate never detects enum *value* additions, so the activity-enum
   extension is hand-written. ``ALTER TYPE ... ADD VALUE`` cannot be used in
   the transaction that references it, so those statements run inside
   ``autocommit_block()``. Nothing in this revision uses the new values, so a
   single revision is safe.

**Downgrade is destructive for Phase 3 activity rows.** PostgreSQL has no
``DROP VALUE``, so removing the added values means recreating each type, which
is only possible once no row uses them. ``downgrade()`` therefore deletes the
``activity_events`` rows that use a Phase 3 value — and only those; campaign,
segment, and Message Studio history is untouched.

Revision ID: d4e5f6a7b8c9
Revises: c3d4e5f6a7b8
Create Date: 2026-08-09

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d4e5f6a7b8c9"
down_revision: str | None = "c3d4e5f6a7b8"
branch_labels: Sequence[str] | str | None = None
depends_on: Sequence[str] | str | None = None

_NEW_EVENT_TYPES = (
    "survey_dataset.imported",
    "survey_dataset.analysis_succeeded",
    "survey_dataset.analysis_failed",
    "survey_response.corrected",
)
_NEW_ENTITY_TYPES = ("survey_dataset", "survey_response")

# The pre-Phase-3 vocabularies, restated so downgrade() can rebuild each type.
_PRIOR_EVENT_TYPES = (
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
)
_PRIOR_ENTITY_TYPES = ("campaign", "audience_segment", "message_run", "message_variant")

_SURVEY_ENUM_TYPES = ("survey_dataset_status", "sentiment_label")

_DATASET_STATE_CONSISTENCY = """
(status IN ('pending', 'running') AND error_code IS NULL AND error_message IS NULL)
OR (status = 'succeeded'
    AND error_code IS NULL AND error_message IS NULL
    AND analyzer_provider IS NOT NULL AND analyzer_model IS NOT NULL
    AND analysis_version IS NOT NULL AND finished_at IS NOT NULL)
OR (status = 'failed' AND error_code IS NOT NULL AND error_message IS NOT NULL)
"""


def _quoted(values: Sequence[str]) -> str:
    return ", ".join(f"'{value}'" for value in values)


def upgrade() -> None:
    # --- activity enum extension (must not run inside this transaction) ----
    with op.get_context().autocommit_block():
        for value in _NEW_EVENT_TYPES:
            op.execute(f"ALTER TYPE activity_event_type ADD VALUE IF NOT EXISTS '{value}'")
        for value in _NEW_ENTITY_TYPES:
            op.execute(f"ALTER TYPE activity_entity_type ADD VALUE IF NOT EXISTS '{value}'")

    # --- survey enum types, created once ----------------------------------
    dataset_status = postgresql.ENUM(
        "pending", "running", "succeeded", "failed", name="survey_dataset_status"
    )
    sentiment_label = postgresql.ENUM("positive", "neutral", "negative", name="sentiment_label")
    bind = op.get_bind()
    dataset_status.create(bind, checkfirst=True)
    sentiment_label.create(bind, checkfirst=True)

    op.create_table(
        "survey_datasets",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("campaign_id", sa.UUID(), nullable=False),
        sa.Column("name", sa.String(length=140), nullable=False),
        sa.Column("source_filename", sa.String(length=255), nullable=False),
        sa.Column(
            "status",
            postgresql.ENUM(name="survey_dataset_status", create_type=False),
            nullable=False,
        ),
        sa.Column("response_count", sa.Integer(), nullable=False),
        sa.Column("analyzer_provider", sa.String(length=40), nullable=True),
        sa.Column("analyzer_model", sa.String(length=160), nullable=True),
        sa.Column("analysis_version", sa.String(length=30), nullable=True),
        sa.Column("error_code", sa.String(length=40), nullable=True),
        sa.Column("error_message", sa.String(length=300), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint(_DATASET_STATE_CONSISTENCY, name="ck_survey_datasets_state_consistency"),
        sa.CheckConstraint(
            "response_count BETWEEN 1 AND 200", name="ck_survey_datasets_response_count_range"
        ),
        sa.ForeignKeyConstraint(["campaign_id"], ["campaigns.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_survey_datasets_campaign_id_created_at",
        "survey_datasets",
        ["campaign_id", sa.literal_column("created_at DESC")],
        unique=False,
    )

    op.create_table(
        "survey_responses",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("dataset_id", sa.UUID(), nullable=False),
        sa.Column("source_row", sa.Integer(), nullable=False),
        sa.Column("response_text", sa.Text(), nullable=False),
        sa.Column("segment_label", sa.String(length=120), nullable=True),
        sa.Column(
            "model_sentiment",
            postgresql.ENUM(name="sentiment_label", create_type=False),
            nullable=True,
        ),
        sa.Column("model_confidence", sa.Float(), nullable=True),
        sa.Column(
            "human_sentiment",
            postgresql.ENUM(name="sentiment_label", create_type=False),
            nullable=True,
        ),
        sa.Column("corrected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint("source_row >= 1", name="ck_survey_responses_source_row_positive"),
        sa.CheckConstraint(
            "char_length(response_text) BETWEEN 1 AND 2000",
            name="ck_survey_responses_text_length",
        ),
        sa.CheckConstraint(
            "(model_sentiment IS NULL AND model_confidence IS NULL) "
            "OR (model_sentiment IS NOT NULL AND model_confidence IS NOT NULL)",
            name="ck_survey_responses_model_pair",
        ),
        sa.CheckConstraint(
            "model_confidence IS NULL OR (model_confidence >= 0 AND model_confidence <= 1)",
            name="ck_survey_responses_confidence_range",
        ),
        sa.CheckConstraint(
            "(human_sentiment IS NULL AND corrected_at IS NULL) "
            "OR (human_sentiment IS NOT NULL AND corrected_at IS NOT NULL "
            "    AND model_sentiment IS NOT NULL)",
            name="ck_survey_responses_correction_pair",
        ),
        sa.ForeignKeyConstraint(["dataset_id"], ["survey_datasets.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("dataset_id", "source_row", name="uq_survey_responses_dataset_row"),
    )
    op.create_index(
        "ix_survey_responses_dataset_id_model_sentiment",
        "survey_responses",
        ["dataset_id", "model_sentiment"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_survey_responses_dataset_id_model_sentiment", table_name="survey_responses")
    op.drop_table("survey_responses")
    op.drop_index("ix_survey_datasets_campaign_id_created_at", table_name="survey_datasets")
    op.drop_table("survey_datasets")

    # Autogenerate omits these: the types outlive the tables that used them.
    bind = op.get_bind()
    for type_name in _SURVEY_ENUM_TYPES:
        postgresql.ENUM(name=type_name).drop(bind, checkfirst=True)

    # Narrow, deliberate deletion: only activity rows using a Phase 3 value.
    # Without it the ALTER COLUMN below fails on the first such row.
    op.execute(
        sa.text(
            "DELETE FROM activity_events "
            f"WHERE event_type::text IN ({_quoted(_NEW_EVENT_TYPES)}) "
            f"   OR entity_type::text IN ({_quoted(_NEW_ENTITY_TYPES)})"
        )
    )

    op.execute(f"CREATE TYPE activity_event_type__old AS ENUM ({_quoted(_PRIOR_EVENT_TYPES)})")
    op.execute(
        "ALTER TABLE activity_events ALTER COLUMN event_type "
        "TYPE activity_event_type__old USING event_type::text::activity_event_type__old"
    )
    op.execute("DROP TYPE activity_event_type")
    op.execute("ALTER TYPE activity_event_type__old RENAME TO activity_event_type")

    op.execute(f"CREATE TYPE activity_entity_type__old AS ENUM ({_quoted(_PRIOR_ENTITY_TYPES)})")
    op.execute(
        "ALTER TABLE activity_events ALTER COLUMN entity_type "
        "TYPE activity_entity_type__old USING entity_type::text::activity_entity_type__old"
    )
    op.execute("DROP TYPE activity_entity_type")
    op.execute("ALTER TYPE activity_entity_type__old RENAME TO activity_entity_type")
