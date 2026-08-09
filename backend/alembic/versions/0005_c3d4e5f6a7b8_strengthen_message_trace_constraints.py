"""strengthen message studio trace constraints

Three corrections found by external review of Phase 2A. Forward-only against
the development database; revisions 0001–0004 are untouched.

1. ``ck_message_variants_workflow_consistency`` left ``revision_reason`` and
   ``revised_claim_scan`` unconstrained, so a ``generated`` row could carry a
   revision reason it never had, and a ``revised`` row could omit the scan of
   the very text it produced. Both columns are now pinned in all three states.

2. ``retry_of_run_id`` was merely indexed, which permitted unlimited sibling
   retries of one source run with no ordering between them. It is now
   **unique**, so a run has at most one direct retry child and retrying a
   failed retry extends a chain. PostgreSQL does not compare NULLs in a unique
   index, so non-retry runs are unaffected.

3. ``provider_metadata`` carried a ``'{}'::jsonb`` server default. Every read
   dispatches on ``schema_version``, and a bare ``{}`` has none — so the
   default could create a row that is unreadable the moment it exists. The
   default is dropped; callers must write a valid ``ProviderMetadataV1``.

This migration alters no Phase 1 table, no enum type, and no data.

Revision ID: c3d4e5f6a7b8
Revises: b2c3d4e5f6a7
Create Date: 2026-08-09

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3d4e5f6a7b8"
down_revision: str | None = "b2c3d4e5f6a7"
branch_labels: Sequence[str] | str | None = None
depends_on: Sequence[str] | str | None = None

_STRENGTHENED_WORKFLOW_CONSISTENCY = """
(workflow_status = 'generated'
   AND critique IS NULL AND revision_requested IS NULL AND revision_reason IS NULL
   AND revised_text IS NULL AND revised_claim_scan IS NULL)
OR (workflow_status = 'critiqued'
   AND critique IS NOT NULL AND revision_requested IS NOT NULL
   AND revision_reason IS NOT NULL AND revised_text IS NULL
   AND revised_claim_scan IS NULL)
OR (workflow_status = 'revised'
   AND critique IS NOT NULL AND revision_requested IS TRUE
   AND revision_reason IS NOT NULL AND revised_text IS NOT NULL
   AND revised_claim_scan IS NOT NULL)
"""

_ORIGINAL_WORKFLOW_CONSISTENCY = """
(workflow_status = 'generated'
   AND critique IS NULL AND revision_requested IS NULL AND revised_text IS NULL)
OR (workflow_status = 'critiqued'
   AND critique IS NOT NULL AND revision_requested IS NOT NULL AND revised_text IS NULL)
OR (workflow_status = 'revised'
   AND critique IS NOT NULL AND revision_requested IS TRUE AND revised_text IS NOT NULL)
"""


def upgrade() -> None:
    op.drop_constraint(
        "ck_message_variants_workflow_consistency", "message_variants", type_="check"
    )
    op.create_check_constraint(
        "ck_message_variants_workflow_consistency",
        "message_variants",
        _STRENGTHENED_WORKFLOW_CONSISTENCY,
    )

    op.drop_index("ix_message_runs_retry_of_run_id", table_name="message_runs")
    op.create_index(
        "uq_message_runs_retry_of_run_id", "message_runs", ["retry_of_run_id"], unique=True
    )

    op.alter_column("message_runs", "provider_metadata", server_default=None)


def downgrade() -> None:
    # Restores the exact Phase 2A shape revision 0003 created.
    # sa.text(), not a bare string: a string is quoted as a SQL literal, which
    # emits DEFAULT '''{}''::jsonb' and fails as invalid JSON. Caught by the
    # throwaway round trip, which is what that round trip is for.
    op.alter_column("message_runs", "provider_metadata", server_default=sa.text("'{}'::jsonb"))

    op.drop_index("uq_message_runs_retry_of_run_id", table_name="message_runs")
    op.create_index(
        "ix_message_runs_retry_of_run_id", "message_runs", ["retry_of_run_id"], unique=False
    )

    op.drop_constraint(
        "ck_message_variants_workflow_consistency", "message_variants", type_="check"
    )
    op.create_check_constraint(
        "ck_message_variants_workflow_consistency",
        "message_variants",
        _ORIGINAL_WORKFLOW_CONSISTENCY,
    )
