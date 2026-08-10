"""Central application configuration.

All runtime configuration is read from the environment (or a local ``.env``
file) exactly once and exposed through a cached :class:`Settings` instance.
No secrets are hardcoded here.
"""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class LLMProvider(StrEnum):
    """Which Message Studio provider implementation is active.

    ``DISABLED`` is the default on purpose: a fresh clone must not look like it
    has working AI. ``FAKE`` is a deterministic local/test provider and has to
    be selected deliberately; ``OPENAI`` additionally requires a key.
    """

    DISABLED = "disabled"
    FAKE = "fake"
    OPENAI = "openai"


class SurveyAnalyzerProvider(StrEnum):
    """Which sentiment analyzer backs Survey Intelligence.

    ``DISABLED`` is the default: a fresh clone must not silently download a
    ~500 MB transformer on first use. ``FAKE`` is deterministic and offline;
    ``HUGGINGFACE`` runs a real BERT-family model locally on CPU.

    No survey text ever reaches a hosted model under any of these — the OpenAI
    provider is for message generation only and is never used for survey
    analysis.
    """

    DISABLED = "disabled"
    FAKE = "fake"
    HUGGINGFACE = "huggingface"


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

    # --- Message Studio (Phase 2) ----------------------------------------
    llm_provider: LLMProvider = Field(
        default=LLMProvider.DISABLED,
        validation_alias="LLM_PROVIDER",
        description="disabled (default) | fake (deterministic demo) | openai (live).",
    )
    openai_api_key: str = Field(
        default="",
        validation_alias="OPENAI_API_KEY",
        description="Only read when LLM_PROVIDER=openai. Never logged or returned.",
    )
    llm_model: str = Field(
        default="",
        validation_alias="LLM_MODEL",
        description="Provider model name. Required for openai; never hardcoded at a call site.",
    )
    llm_timeout_seconds: float = Field(
        default=45.0, validation_alias="LLM_TIMEOUT_SECONDS", gt=0, le=300
    )
    llm_max_segments_per_run: int = Field(
        default=3, validation_alias="LLM_MAX_SEGMENTS_PER_RUN", ge=1, le=3
    )
    llm_max_variants_per_segment: int = Field(
        default=2, validation_alias="LLM_MAX_VARIANTS_PER_SEGMENT", ge=1, le=2
    )
    llm_run_stale_minutes: int = Field(
        default=5, validation_alias="LLM_RUN_STALE_MINUTES", ge=1, le=1440
    )

    # --- Survey Intelligence (Phase 3) -----------------------------------
    survey_analyzer_provider: SurveyAnalyzerProvider = Field(
        default=SurveyAnalyzerProvider.DISABLED,
        validation_alias="SURVEY_ANALYZER_PROVIDER",
        description="disabled (default) | fake (deterministic) | huggingface (local BERT-family).",
    )
    survey_analyzer_model: str = Field(
        default="cardiffnlp/twitter-roberta-base-sentiment-latest",
        validation_alias="SURVEY_ANALYZER_MODEL",
        description="Hugging Face model id. Downloaded and run locally; never a hosted API.",
    )
    survey_analyzer_max_length: int = Field(
        default=256, validation_alias="SURVEY_ANALYZER_MAX_LENGTH", ge=32, le=512
    )
    survey_analyzer_batch_size: int = Field(
        default=16, validation_alias="SURVEY_ANALYZER_BATCH_SIZE", ge=1, le=64
    )

    @property
    def survey_analyzer_configured(self) -> bool:
        """True when the selected analyzer can actually classify."""
        return self.survey_analyzer_provider is not SurveyAnalyzerProvider.DISABLED

    @property
    def is_local(self) -> bool:
        """True when running in a local development environment."""
        return self.app_env.lower() in {"local", "dev", "development"}

    @property
    def message_studio_configured(self) -> bool:
        """True when the selected provider has everything it needs to run.

        Deliberately does not expose *why* a provider is unconfigured beyond
        this boolean — the config endpoint must never hint at key contents.
        """
        if self.llm_provider is LLMProvider.FAKE:
            return True
        if self.llm_provider is LLMProvider.OPENAI:
            return bool(self.openai_api_key.strip()) and bool(self.llm_model.strip())
        return False


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings singleton."""
    return Settings()
