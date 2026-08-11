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


class TestApiDocumentationSurface:
    """The deployed API is unauthenticated, so its schema is a list of every
    mutation a stranger can call. Hiding it removes a convenience, not a
    control — the service-layer protection rules are what actually refuse a
    write, and they behave identically whether or not /docs is served.
    """

    def _client(self, **overrides) -> TestClient:
        from app.core.config import Settings
        from app.main import create_app

        return TestClient(
            create_app(Settings(LLM_PROVIDER="fake", SURVEY_ANALYZER_PROVIDER="fake", **overrides))
        )

    def test_production_serves_neither_interface_nor_the_schema(self) -> None:
        client = self._client(APP_ENV="production")

        assert client.get("/docs").status_code == 404
        assert client.get("/redoc").status_code == 404
        assert client.get("/openapi.json").status_code == 404

    def test_local_development_keeps_all_three(self) -> None:
        client = self._client(APP_ENV="local")

        assert client.get("/docs").status_code == 200
        assert client.get("/redoc").status_code == 200
        assert client.get("/openapi.json").status_code == 200

    def test_withholding_the_schema_is_what_closes_the_interfaces(self) -> None:
        """Not a path blacklist: both renderers read the schema URL, so
        removing it is what makes them 404. Asserted so a later change that
        re-adds `openapi_url` cannot quietly reopen /docs.
        """
        from app.core.config import Settings
        from app.main import create_app

        app = create_app(
            Settings(APP_ENV="production", LLM_PROVIDER="fake", SURVEY_ANALYZER_PROVIDER="fake")
        )

        assert app.openapi_url is None
        assert app.docs_url is None
        assert app.redoc_url is None

    def test_health_readiness_and_the_api_are_untouched(self) -> None:
        """Only the documentation goes; every real route stays."""
        client = self._client(APP_ENV="production")

        assert client.get("/health").status_code == 200
        # A real API route still routes — 200 or a normal error, never 404.
        assert client.get("/api/v1/campaigns").status_code != 404

    def test_an_unrecognised_environment_is_not_treated_as_production(self) -> None:
        """A typo in APP_ENV must not silently enable a production-only
        relaxation. This one is safe either way, which is exactly why it is
        the right place to prove the rule.
        """
        client = self._client(APP_ENV="prodcution")

        assert client.get("/openapi.json").status_code == 200
