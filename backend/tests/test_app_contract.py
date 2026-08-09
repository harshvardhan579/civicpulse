"""Sanity checks on the application as a whole: import, OpenAPI, and the
Phase 0 liveness/readiness contract, which Phase 1 must not disturb.
"""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_app_imports_and_builds_successfully() -> None:
    from app.main import create_app

    app = create_app()
    assert app.title == "CivicPulse API"


def test_openapi_exposes_phase_1_routes(client: TestClient) -> None:
    response = client.get("/openapi.json")

    assert response.status_code == 200
    paths = response.json()["paths"]
    assert "/api/v1/campaigns" in paths
    assert "/api/v1/campaigns/{campaign_id}" in paths
    assert "/api/v1/campaigns/{campaign_id}/segments" in paths
    assert "/api/v1/campaigns/{campaign_id}/segments/{segment_id}" in paths
    assert "/api/v1/activity" in paths
    assert "/api/v1/overview" in paths
    # Phase 0 endpoints remain at the root, not under /api/v1.
    assert "/health" in paths
    assert "/ready" in paths


def test_health_remains_database_independent(client: TestClient, app) -> None:
    from app.db.session import DatabaseUnavailableError, get_database_check

    def _unreachable() -> None:
        raise DatabaseUnavailableError("simulated outage")

    app.dependency_overrides[get_database_check] = lambda: _unreachable

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_ready_still_returns_503_when_database_check_fails(client: TestClient, app) -> None:
    from app.db.session import DatabaseUnavailableError, get_database_check

    def _unreachable() -> None:
        raise DatabaseUnavailableError("simulated outage")

    app.dependency_overrides[get_database_check] = lambda: _unreachable

    response = client.get("/ready")

    assert response.status_code == 503
