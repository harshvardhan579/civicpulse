"""Database engine, sessions, and the readiness probe.

SQLAlchemy 2.x style APIs are used throughout. The engine is created lazily so
that importing the application never opens a connection — this keeps unit tests
fast and lets the API start before PostgreSQL finishes accepting connections.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator
from functools import lru_cache
from typing import Annotated

from fastapi import Depends
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings

logger = logging.getLogger(__name__)


class DatabaseUnavailableError(RuntimeError):
    """Raised when the database cannot service a trivial query."""


@lru_cache
def get_engine() -> Engine:
    """Return the process-wide SQLAlchemy engine, creating it on first use."""
    settings = get_settings()
    return create_engine(
        settings.database_url,
        # Recycle dead connections transparently; PostgreSQL may restart
        # independently of the API container during local development.
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
        echo=False,
    )


@lru_cache
def get_sessionmaker() -> sessionmaker[Session]:
    """Return the configured session factory."""
    return sessionmaker(bind=get_engine(), autoflush=False, expire_on_commit=False)


def get_session() -> Iterator[Session]:
    """FastAPI dependency yielding a scoped SQLAlchemy session.

    Services are responsible for committing their own transaction once every
    change validates. Any exception that reaches this dependency rolls the
    transaction back explicitly, so a route that raises never leaves a partial
    mutation (e.g. a campaign with only some of its initial segments) visible
    to the next request.
    """
    session = get_sessionmaker()()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


SessionDep = Annotated[Session, Depends(get_session)]
"""Shared FastAPI dependency type alias for an injected database session."""


def check_database_connection() -> None:
    """Verify PostgreSQL is reachable *and* carrying a usable schema.

    A ``SELECT 1`` alone would report ready against an empty database — the
    exact state between a service starting and its migration finishing, which
    is when a readiness probe most needs to say no. So this also asks Alembic
    which revision is stamped, and requires one to be present.

    It deliberately does **not** check for a *specific* revision: the deploy
    order is migrate-then-start, and pinning a revision here would make every
    schema change a coordinated two-step release. Nor does it return the
    revision to the caller — a readiness payload is public, and the schema
    history is not something it needs to publish.

    Raises:
        DatabaseUnavailableError: if the query cannot be executed or no schema
            revision is stamped. The original exception is chained for
            server-side diagnostics, but callers must not forward its text.
    """
    try:
        with get_engine().connect() as connection:
            connection.execute(text("SELECT 1"))
            revision = connection.execute(
                text("SELECT version_num FROM alembic_version LIMIT 1")
            ).scalar()
            if not revision:
                raise DatabaseUnavailableError("No schema revision is stamped")
    except SQLAlchemyError as exc:
        # Logged server-side with a traceback for debugging. SQLAlchemy masks
        # the password in URL representations, and the HTTP response below
        # never includes any of this detail.
        logger.warning("Database readiness probe failed (%s)", type(exc).__name__, exc_info=True)
        raise DatabaseUnavailableError("Database readiness probe failed") from exc


def get_database_check() -> Callable[[], None]:
    """Provide the readiness probe as a FastAPI dependency.

    Injecting the callable (rather than calling it directly in the route) lets
    tests override database behaviour deterministically.
    """
    return check_database_connection
