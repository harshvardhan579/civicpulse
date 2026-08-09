"""Shared declarative base and timestamp mixin for all Phase 1 models."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, func
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """Declarative base for every CivicPulse ORM model."""


class TimestampMixin:
    """Adds timezone-aware ``created_at``/``updated_at`` columns.

    ``updated_at`` is maintained by the database itself (``onupdate``), so it
    changes precisely when a row's other columns actually change — including
    updates made outside the ORM layer.

    Uses ``clock_timestamp()`` rather than ``now()``: Postgres's ``now()`` is
    scoped to the *transaction*, not the statement, so several rows written
    within one transaction (a nested campaign+segments create, a seed run)
    would otherwise all receive the exact same timestamp and become
    indistinguishable for "most recent" ordering. ``clock_timestamp()``
    returns actual wall-clock time on every call.
    """

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.clock_timestamp(),
        onupdate=func.clock_timestamp(),
    )


def uuid_pk() -> Mapped[uuid.UUID]:
    """Return a UUID primary-key column, generated application-side.

    A plain factory function (not a mixin) because SQLAlchemy needs the
    ``primary_key`` column defined directly on each mapped class.
    """
    return mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
