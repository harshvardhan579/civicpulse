"""Tests for environment-driven configuration.

`CORS_ORIGINS` is a list field read from a plain environment variable, which is
the case pydantic-settings would otherwise try to JSON-decode. These tests pin
the comma-separated format that Docker Compose actually passes in.
"""

from __future__ import annotations

import pytest

from app.core.config import Settings


def test_cors_origins_parses_a_comma_separated_environment_value(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173,https://civicpulse.example")

    settings = Settings()

    assert settings.cors_origins == [
        "http://localhost:5173",
        "https://civicpulse.example",
    ]


def test_cors_origins_ignores_surrounding_whitespace_and_empty_entries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CORS_ORIGINS", " http://localhost:5173 , ,http://127.0.0.1:5173")

    settings = Settings()

    assert settings.cors_origins == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


def test_defaults_apply_when_the_environment_is_empty(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for variable in ("APP_ENV", "CORS_ORIGINS", "DATABASE_URL", "LOG_LEVEL"):
        monkeypatch.delenv(variable, raising=False)

    settings = Settings()

    assert settings.app_env == "local"
    assert settings.is_local is True
    assert settings.cors_origins == ["http://localhost:5173"]
    assert settings.service_name == "civicpulse-api"


def test_database_url_is_read_from_the_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg://user:secret@postgres:5432/civicpulse")

    settings = Settings()

    assert settings.database_url == ("postgresql+psycopg://user:secret@postgres:5432/civicpulse")


class TestDatabaseUrlDriverNormalisation:
    """A managed provider hands out a driverless URL; we install psycopg 3.

    Railway's `${{Postgres.DATABASE_URL}}` is a plain `postgresql://` URL.
    SQLAlchemy reads an absent driver as psycopg2, which this project does not
    install, so the first connection died with ModuleNotFoundError during the
    initial production deployment. Requiring every deployment to hand-edit the
    URL would mean copying a credential out of a reference variable.
    """

    @pytest.mark.parametrize("scheme", ["postgresql", "postgres"])
    def test_a_driverless_url_gains_the_psycopg_driver(self, scheme: str) -> None:
        settings = Settings(DATABASE_URL=f"{scheme}://user:pw@db.internal:5432/civicpulse")
        assert settings.database_url == "postgresql+psycopg://user:pw@db.internal:5432/civicpulse"

    def test_an_explicit_driver_is_left_alone(self) -> None:
        url = "postgresql+psycopg://user:pw@db.internal:5432/civicpulse"
        assert Settings(DATABASE_URL=url).database_url == url

    def test_a_non_postgres_url_is_untouched(self) -> None:
        """The normalisation must not silently rewrite an unrelated backend."""
        url = "sqlite+pysqlite:///:memory:"
        assert Settings(DATABASE_URL=url).database_url == url

    def test_query_parameters_survive(self) -> None:
        settings = Settings(DATABASE_URL="postgresql://u:p@h:5432/db?sslmode=require")
        assert settings.database_url.endswith("/db?sslmode=require")
        assert settings.database_url.startswith("postgresql+psycopg://")
