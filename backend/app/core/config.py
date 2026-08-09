"""Central application configuration.

All runtime configuration is read from the environment (or a local ``.env``
file) exactly once and exposed through a cached :class:`Settings` instance.
No secrets are hardcoded here.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application settings loaded from the environment."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # --- Application -----------------------------------------------------
    app_env: str = Field(
        default="local",
        validation_alias="APP_ENV",
        description="Deployment environment name, e.g. local | ci | production.",
    )
    app_name: str = "CivicPulse API"
    app_version: str = "0.1.0"
    service_name: str = "civicpulse-api"
    log_level: str = Field(default="INFO", validation_alias="LOG_LEVEL")

    # --- Database --------------------------------------------------------
    # Default targets the Docker Compose service hostname. Local development
    # credentials only — never a production secret.
    database_url: str = Field(
        default="postgresql+psycopg://civicpulse:civicpulse@postgres:5432/civicpulse",
        validation_alias="DATABASE_URL",
        description="SQLAlchemy database URL using the psycopg 3 driver.",
    )

    # --- CORS ------------------------------------------------------------
    # `NoDecode` stops pydantic-settings from trying to JSON-decode the raw
    # environment value, so the validator below receives the plain string and
    # `CORS_ORIGINS=http://a,http://b` works as written.
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default=["http://localhost:5173"],
        validation_alias="CORS_ORIGINS",
        description="Comma-separated list of browser origins allowed to call the API.",
    )

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_cors_origins(cls, value: object) -> object:
        """Accept a comma-separated string so the value is easy to set in Compose."""
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @property
    def is_local(self) -> bool:
        """True when running in a local development environment."""
        return self.app_env.lower() in {"local", "dev", "development"}


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings singleton."""
    return Settings()
