"""Add ``campaigns.protection`` for public-demo release hardening.

Protection is set on the campaign — the root of the aggregate — so segments,
message runs, variants, survey datasets, responses, and corrections all inherit
one answer instead of every child table growing its own flag.

**Every existing row becomes ``none``**, deliberately. `none` means an ordinary
record: fully mutable, and *never* a cleanup candidate. The other two values
are positive markers written on purpose — `showcase` by the production seed,
`visitor` by a public-demo visitor's own creation. That distinction is the
whole point: "temporary" must never mean "anything not protected", or a local
developer's ordinary campaigns would become eligible for deletion.

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2026-08-10
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "f6a7b8c9d0e1"
down_revision: str | None = "e5f6a7b8c9d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ENUM_NAME = "campaign_protection"
_VALUES = ("none", "showcase", "visitor")


def upgrade() -> None:
    protection = postgresql.ENUM(*_VALUES, name=_ENUM_NAME, create_type=False)
    protection.create(op.get_bind(), checkfirst=True)

    op.add_column(
        "campaigns",
        sa.Column(
            "protection",
            postgresql.ENUM(*_VALUES, name=_ENUM_NAME, create_type=False),
            nullable=False,
            server_default="none",
        ),
    )
    op.create_index("ix_campaigns_protection", "campaigns", ["protection"])


def downgrade() -> None:
    op.drop_index("ix_campaigns_protection", table_name="campaigns")
    op.drop_column("campaigns", "protection")
    # Safe to drop unconditionally: this revision created the type and it is
    # referenced by nothing else.
    postgresql.ENUM(name=_ENUM_NAME).drop(op.get_bind(), checkfirst=True)
