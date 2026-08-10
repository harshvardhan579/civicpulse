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


@pytest.fixture
def fake_provider_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Select the deterministic fake provider for the duration of one test.

    Sets the real environment variable and clears the settings cache rather
    than patching a mock over ``get_provider``, so the code path under test is
    the same one production uses — only the provider implementation differs.

    No test ever selects ``openai``; nothing in this suite may call a paid
    model.
    """
    monkeypatch.setenv("LLM_PROVIDER", "fake")
    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


@pytest.fixture
def disabled_provider_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Leave the studio switched off, the default a fresh clone gets."""
    monkeypatch.setenv("LLM_PROVIDER", "disabled")
    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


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


def assert_is_disposable_test_database(database_name: str | None) -> None:
    """Refuse any database name that is not a dedicated ``*_test`` database.

    Separated from the reset itself so the guard can be exercised without a
    connection: a safety check that can only be tested by actually dropping a
    schema is a safety check nobody will test.
    """
    if not database_name or not database_name.endswith(_TEST_DATABASE_SUFFIX):
        raise RuntimeError(
            f"Refusing to reset schema on {database_name!r}: "
            f"only a '{_TEST_DATABASE_SUFFIX}' database may be rebuilt."
        )


def _reset_test_schema(test_engine: Engine) -> None:
    """Rebuild the test schema from scratch so it always matches the models.

    ``create_all`` is additive: it will not alter an existing PostgreSQL enum
    type, so a test database created before a new enum value was added keeps
    the old type and every insert using the new value fails with a DataError.
    Dropping the schema first makes the rebuild unconditional, which is what a
    ``create_all``-based test database should do anyway.

    The name is checked **before any connection is opened**, so a misconfigured
    DATABASE_URL is rejected without ever reaching a real database.
    """
    assert_is_disposable_test_database(test_engine.url.database)

    with test_engine.connect() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE"))
        connection.execute(text("CREATE SCHEMA public"))
        connection.commit()


@pytest.fixture(scope="session")
def engine() -> Iterator[Engine]:
    app_url = make_url(get_settings().database_url)
    test_database_name = f"{app_url.database}{_TEST_DATABASE_SUFFIX}"
    test_url = app_url.set(database=test_database_name)

    _ensure_test_database_exists(app_url, test_database_name)

    test_engine = create_engine(test_url)
    _reset_test_schema(test_engine)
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


@pytest.fixture
def fake_analyzer_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Select the deterministic survey analyzer for one test.

    Sets the real environment variable and clears the settings cache rather
    than patching a mock over ``get_analyzer``, so the code path under test is
    production's. No test ever selects ``huggingface``: nothing in this suite
    may download a model or touch the network.
    """
    monkeypatch.setenv("SURVEY_ANALYZER_PROVIDER", "fake")
    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


@pytest.fixture
def disabled_analyzer_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Leave survey analysis switched off, the default a fresh clone gets."""
    monkeypatch.setenv("SURVEY_ANALYZER_PROVIDER", "disabled")
    get_settings.cache_clear()
    try:
        yield
    finally:
        get_settings.cache_clear()


@pytest.fixture
def install_analyzer(monkeypatch: pytest.MonkeyPatch):
    """Install a pre-configured analyzer for one test.

    Shared by every survey test module, so it lives here rather than being
    imported across test files — importing a fixture from another module
    shadows it at the point of use and is a lint error waiting to happen.

    Failure injection lives in the fake analyzer's constructor and is reachable
    only from a fixture like this — never from a request field or an
    environment variable.
    """

    def _install(analyzer=None, **kwargs):
        from app.survey.fake_analyzer import FakeSentimentAnalyzer

        resolved = analyzer if analyzer is not None else FakeSentimentAnalyzer(**kwargs)
        monkeypatch.setattr("app.survey.factory.get_analyzer", lambda settings=None: resolved)
        return resolved

    return _install
