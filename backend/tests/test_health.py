"""Tests for the liveness and readiness endpoints.

The database probe is injected as a FastAPI dependency, so these tests replace
it with deterministic stand-ins. Real PostgreSQL connectivity is verified by
Docker Compose (`curl /ready` against the running stack), not here.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.db.session import DatabaseUnavailableError, get_database_check
from app.main import create_app


@pytest.fixture(name="app")
def app_fixture() -> FastAPI:
    """Return a fresh application instance for each test."""
    return create_app()


@pytest.fixture(name="client")
def client_fixture(app: FastAPI) -> Iterator[TestClient]:
    """Return a test client whose database probe reports success."""
    app.dependency_overrides[get_database_check] = lambda: _healthy_database
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _healthy_database() -> None:
    """Stand in for a reachable database."""
    return None


def _unreachable_database() -> None:
    """Stand in for an unreachable database."""
    raise DatabaseUnavailableError("Database readiness probe failed")


def _override_database(app: FastAPI, probe: Callable[[], None]) -> None:
    app.dependency_overrides[get_database_check] = lambda: probe


def test_health_returns_ok_status_and_service_name(client: TestClient) -> None:
    response = client.get("/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "civicpulse-api"
    assert payload["version"] == "0.1.0"


def test_health_does_not_depend_on_the_database(app: FastAPI) -> None:
    """Liveness must stay green even while PostgreSQL is down."""
    _override_database(app, _unreachable_database)

    with TestClient(app) as client:
        response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_ready_returns_ready_when_database_is_reachable(client: TestClient) -> None:
    response = client.get("/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ready", "database": "connected"}


def test_ready_returns_503_when_database_is_unavailable(app: FastAPI) -> None:
    _override_database(app, _unreachable_database)

    with TestClient(app) as client:
        response = client.get("/ready")

    assert response.status_code == 503
    payload = response.json()
    assert payload["status"] == "unavailable"
    assert payload["database"] == "unreachable"
    assert payload["detail"] == "Database readiness check failed."


def test_ready_failure_does_not_leak_connection_details(app: FastAPI) -> None:
    """The 503 body must not expose credentials or the connection string."""
    _override_database(app, _unreachable_database)

    with TestClient(app) as client:
        response = client.get("/ready")

    body = response.text.lower()
    for secret_marker in ("postgresql", "psycopg", "password", "@postgres", "5432"):
        assert secret_marker not in body


def test_openapi_document_exposes_both_probes(client: TestClient) -> None:
    response = client.get("/openapi.json")

    assert response.status_code == 200
    schema = response.json()
    assert schema["info"]["title"] == "CivicPulse API"
    assert "/health" in schema["paths"]
    assert "/ready" in schema["paths"]
    assert "503" in schema["paths"]["/ready"]["get"]["responses"]
