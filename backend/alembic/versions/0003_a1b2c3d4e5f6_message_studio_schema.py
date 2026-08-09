"""message studio schema

Creates the two Phase 2 tables (``message_runs``, ``message_variants``), their
five enum types, named CHECK constraints, and indexes.

Generated with ``alembic revision --autogenerate`` and then hand-corrected.
Autogenerate produced the tables, CHECKs, foreign keys, and the composite index
correctly, but — as in Phase 1 — its ``downgrade()`` did **not** drop the enum
types it implicitly created. Left as generated, a downgrade would leave five
orphaned types behind and the next upgrade would fail with "type already
exists". The explicit drops at the end of ``downgrade()`` are the fix.

Revision ID: a1b2c3d4e5f6
Revises: 31c1abff20d4
Create Date: 2026-08-09

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1b2c3d4e5f6"
down_revision: str | None = "31c1abff20d4"
branch_labels: Sequence[str] | str | None = None
depends_on: Sequence[str] | str | None = None

# Enum types this revision creates implicitly through its column definitions.
# Alembic does not track them for removal, so downgrade() drops them by name.
_ENUM_TYPES = (
    "message_run_status",
    "message_channel",
    "message_objective",
    "variant_workflow_status",
    "variant_review_status",
)


def upgrade() -> None:
    op.create_table(
        "message_runs",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("campaign_id", sa.UUID(), nullable=False),
        sa.Column("retry_of_run_id", sa.UUID(), nullable=True),
        sa.Column(
            "status",
            sa.Enum("running", "succeeded", "partial", "failed", name="message_run_status"),
            nullable=False,
        ),
        sa.Column(
            "channel",
            sa.Enum("community_update", "flyer_blurb", "faq_answer", name="message_channel"),
            nullable=False,
        ),
        sa.Column(
            "objective",
            sa.Enum(
                "explain_proposal",
                "invite_feedback",
                "answer_common_question",
                name="message_objective",
            ),
            nullable=False,
        ),
        sa.Column("guidance", sa.String(length=500), nullable=True),
        sa.Column("variants_per_segment", sa.Integer(), nullable=False),
        sa.Column("input_snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "provider_metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(length=40), nullable=False),
        sa.Column("model", sa.String(length=120), nullable=False),
        sa.Column("prompt_version", sa.String(length=30), nullable=False),
        sa.Column("schema_version", sa.String(length=30), nullable=False),
        sa.Column("error_code", sa.String(length=40), nullable=True),
        sa.Column("error_message", sa.String(length=300), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_synthetic", sa.Boolean(), server_default=sa.text("true"), nullable=False),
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
        sa.CheckConstraint(
            "\n(status = 'running'\n   AND finished_at IS NULL AND error_code IS NULL "
            "AND error_message IS NULL)\nOR (status = 'succeeded'\n   AND finished_at IS NOT NULL "
            "AND error_code IS NULL AND error_message IS NULL)\nOR (status IN "
            "('partial', 'failed')\n   AND finished_at IS NOT NULL AND error_code IS NOT NULL "
            "AND error_message IS NOT NULL)\n",
            name="ck_message_runs_state_consistency",
        ),
        sa.CheckConstraint(
            "jsonb_typeof(input_snapshot -> 'segments') = 'array' AND "
            "jsonb_array_length(input_snapshot -> 'segments') BETWEEN 1 AND 3",
            name="ck_message_runs_segment_count_range",
        ),
        sa.CheckConstraint(
            "variants_per_segment BETWEEN 1 AND 2",
            name="ck_message_runs_variants_per_segment_range",
        ),
        sa.ForeignKeyConstraint(["campaign_id"], ["campaigns.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["retry_of_run_id"], ["message_runs.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_message_runs_campaign_id_created_at",
        "message_runs",
        ["campaign_id", sa.literal_column("created_at DESC")],
        unique=False,
    )
    op.create_index(
        "ix_message_runs_retry_of_run_id", "message_runs", ["retry_of_run_id"], unique=False
    )

    op.create_table(
        "message_variants",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("audience_segment_id", sa.UUID(), nullable=True),
        sa.Column("segment_name_snapshot", sa.String(length=120), nullable=False),
        sa.Column("variant_index", sa.Integer(), nullable=False),
        sa.Column(
            "workflow_status",
            sa.Enum("generated", "critiqued", "revised", name="variant_workflow_status"),
            nullable=False,
        ),
        sa.Column("original_text", sa.Text(), nullable=False),
        sa.Column("original_rationale", sa.Text(), nullable=False),
        sa.Column("critique", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("revision_requested", sa.Boolean(), nullable=True),
        sa.Column("revision_reason", sa.String(length=500), nullable=True),
        sa.Column("revised_text", sa.Text(), nullable=True),
        sa.Column("original_claim_scan", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("revised_claim_scan", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "review_status",
            sa.Enum("pending", "approved", "rejected", name="variant_review_status"),
            server_default="pending",
            nullable=False,
        ),
        sa.Column("human_edited_text", sa.Text(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.CheckConstraint(
            "(review_status = 'pending' AND reviewed_at IS NULL) OR "
            "(review_status IN ('approved', 'rejected') AND reviewed_at IS NOT NULL)",
            name="ck_message_variants_review_consistency",
        ),
        sa.CheckConstraint(
            "\n(workflow_status = 'generated'\n   AND critique IS NULL "
            "AND revision_requested IS NULL AND revised_text IS NULL)\n"
            "OR (workflow_status = 'critiqued'\n   AND critique IS NOT NULL "
            "AND revision_requested IS NOT NULL AND revised_text IS NULL)\n"
            "OR (workflow_status = 'revised'\n   AND critique IS NOT NULL "
            "AND revision_requested IS TRUE AND revised_text IS NOT NULL)\n",
            name="ck_message_variants_workflow_consistency",
        ),
        sa.CheckConstraint(
            "(human_edited_text IS NULL AND edited_at IS NULL) OR "
            "(human_edited_text IS NOT NULL AND edited_at IS NOT NULL)",
            name="ck_message_variants_edit_consistency",
        ),
        sa.CheckConstraint(
            "variant_index BETWEEN 1 AND 2", name="ck_message_variants_variant_index_range"
        ),
        sa.ForeignKeyConstraint(
            ["audience_segment_id"], ["audience_segments.id"], ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["run_id"], ["message_runs.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        # Standard NULLS DISTINCT: the constraint stops duplicate variants being
        # written (segment_id is always non-null then). NULLS NOT DISTINCT would
        # make the FK's SET NULL action fail when a campaign's segments are
        # deleted, because every variant_index=1 row would collapse to
        # (run, NULL, 1).
        sa.UniqueConstraint(
            "run_id",
            "audience_segment_id",
            "variant_index",
            name="uq_message_variants_run_segment_index",
        ),
    )
    op.create_index(
        "ix_message_variants_audience_segment_id",
        "message_variants",
        ["audience_segment_id"],
        unique=False,
    )
    op.create_index(
        "ix_message_variants_run_id_review_status",
        "message_variants",
        ["run_id", "review_status"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_message_variants_run_id_review_status", table_name="message_variants")
    op.drop_index("ix_message_variants_audience_segment_id", table_name="message_variants")
    op.drop_table("message_variants")
    op.drop_index("ix_message_runs_retry_of_run_id", table_name="message_runs")
    op.drop_index("ix_message_runs_campaign_id_created_at", table_name="message_runs")
    op.drop_table("message_runs")

    # Autogenerate omits these: the types were created implicitly by the column
    # definitions above and are not dropped with their tables.
    bind = op.get_bind()
    for type_name in _ENUM_TYPES:
        postgresql.ENUM(name=type_name).drop(bind, checkfirst=True)
