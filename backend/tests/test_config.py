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
    monkeypatch.setenv(
        "CORS_ORIGINS", "http://localhost:5173,https://civicpulse.example"
    )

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
    monkeypatch.setenv(
        "DATABASE_URL", "postgresql+psycopg://user:secret@postgres:5432/civicpulse"
    )

    settings = Settings()

    assert settings.database_url == (
        "postgresql+psycopg://user:secret@postgres:5432/civicpulse"
    )
