"""Shared pytest fixtures for API and service-layer tests.

Tests run against a real PostgreSQL database rather than SQLite, because the
schema uses Postgres-native UUID, JSONB, enum, and functional-index features
whose semantics a different database wouldn't faithfully exercise. They run
against a *dedicated* ``<database>_test`` database — created here on first use
via ``Base.metadata.create_all`` — rather than the developer's own database
that Docker Compose migrates and the seed script populates. Two isolation
layers combine: this fixture keeps tests from ever seeing seeded/demo data at
all, and ``db_session`` wraps each individual test in its own transaction that
is always rolled back, so tests never share mutable state with each other
either. The real Alembic migration path is verified separately (and more
appropriately) via the live Docker Compose stack, not through this suite.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.engine.url import URL
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import get_database_check, get_session
from app.main import create_app
from app.models import Base

_TEST_DATABASE_SUFFIX = "_test"


def _ensure_test_database_exists(admin_url: URL, test_database_name: str) -> None:
    """Create the isolated test database on first use, if it isn't there yet.

    Connects with the app's own credentials to its normal database (which
    Compose guarantees exists) purely to issue `CREATE DATABASE`, since a
    fresh connection cannot be opened to a database that doesn't exist yet.
    """
    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    try:
        with admin_engine.connect() as connection:
            exists = connection.execute(
                text("SELECT 1 FROM pg_database WHERE datname = :name"),
                {"name": test_database_name},
            ).first()
            if exists is None:
                # Database names cannot be bound as query parameters; this
                # name is a fixed literal we control, never user input.
                connection.execute(text(f'CREATE DATABASE "{test_database_name}"'))
    finally:
        admin_engine.dispose()


@pytest.fixture(scope="session")
def engine() -> Iterator[Engine]:
    app_url = make_url(get_settings().database_url)
    test_database_name = f"{app_url.database}{_TEST_DATABASE_SUFFIX}"
    test_url = app_url.set(database=test_database_name)

    _ensure_test_database_exists(app_url, test_database_name)

    test_engine = create_engine(test_url)
    Base.metadata.create_all(test_engine)
    yield test_engine
    test_engine.dispose()


@pytest.fixture
def db_session(engine: Engine) -> Iterator[Session]:
    """A Session bound to a connection whose outer transaction is always rolled back.

    Application code calls ``session.commit()`` freely, exactly as it does in
    production. With ``join_transaction_mode="create_savepoint"``, each of
    those commits only releases a SAVEPOINT — it never ends the outer
    transaction started below — so the rollback in the ``finally`` block
    always discards everything this test did, regardless of how many times
    the code under test committed.
    """
    connection = engine.connect()
    outer_transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")

    try:
        yield session
    finally:
        session.close()
        outer_transaction.rollback()
        connection.close()


def _healthy_database() -> None:
    """Stand in for a reachable database in the readiness probe."""
    return None


@pytest.fixture
def app(db_session: Session) -> FastAPI:
    """A fresh FastAPI app whose DB session and readiness probe are overridden."""
    application = create_app()
    application.dependency_overrides[get_session] = lambda: db_session
    application.dependency_overrides[get_database_check] = lambda: _healthy_database
    return application


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client
