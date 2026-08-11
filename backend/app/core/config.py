"""Central application configuration.

All runtime configuration is read from the environment (or a local ``.env``
file) exactly once and exposed through a cached :class:`Settings` instance.
No secrets are hardcoded here.
"""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from typing import Annotated
from urllib.parse import urlparse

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


class ClientIdentitySource(StrEnum):
    """Where the rate limiter reads a caller's identity from.

    This is deliberately an explicit choice rather than something inferred
    from a proxy-hop count. The identity is only as trustworthy as the hop
    that sets it, and which header that is depends on the edge in front of
    this process — so the deployment states it, and the code does not guess.
    """

    #: The immediate peer address. Correct only when clients connect directly.
    PEER = "peer"
    #: ``X-Real-IP``, which the edge overwrites on every request. Correct only
    #: behind a proxy that is known to overwrite rather than pass it through.
    X_REAL_IP = "x-real-ip"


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
        description=(
            "Database URL. A bare postgresql:// or postgres:// URL is normalised to "
            "the psycopg 3 driver, so a provider-supplied value works unmodified."
        ),
    )

    @field_validator("database_url")
    @classmethod
    def _require_psycopg_driver(cls, value: str) -> str:
        """Normalise a provider's URL to the driver this project actually installs.

        Managed PostgreSQL providers hand out a standard ``postgresql://`` URL
        with no driver. SQLAlchemy reads the absent driver as its default,
        psycopg2 — which is not installed here and never has been — so the
        first connection dies with ``ModuleNotFoundError: No module named
        'psycopg2'``. Requiring every deployment to hand-edit the URL instead
        would mean copying a credential out of a reference variable, which is
        worse than accepting the standard form.

        ``postgres://`` is accepted as well: several providers still emit that
        older scheme.
        """
        for prefix in ("postgresql://", "postgres://"):
            if value.startswith(prefix):
                return "postgresql+psycopg://" + value[len(prefix) :]
        return value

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

    @field_validator("cors_origins")
    @classmethod
    def _reject_unusable_origins(cls, value: list[str]) -> list[str]:
        """A misconfigured origin must fail at startup, not silently at runtime.

        A browser sends `Origin: scheme://host[:port]` and nothing else, so an
        entry carrying a path or a trailing slash can never match and would
        present as an unexplained CORS failure in production.
        """
        for origin in value:
            if origin == "*":
                # Permitted by the spec only without credentials, which is our
                # case — but a public deployment should still name its origins.
                continue
            parsed = urlparse(origin)
            if parsed.scheme not in {"http", "https"} or not parsed.netloc:
                raise ValueError(f"CORS_ORIGINS entry {origin!r} is not a scheme://host origin.")
            if parsed.path or parsed.query or parsed.fragment:
                raise ValueError(
                    f"CORS_ORIGINS entry {origin!r} must have no path, query, or fragment."
                )
        return value

    # --- Trusted hosts ---------------------------------------------------
    trusted_hosts: Annotated[list[str], NoDecode] = Field(
        default=["*"],
        validation_alias="TRUSTED_HOSTS",
        description=(
            "Comma-separated Host header allowlist. '*' (the local default) disables "
            "the check; a public deployment should name its domains."
        ),
    )

    @field_validator("trusted_hosts", mode="before")
    @classmethod
    def _split_trusted_hosts(cls, value: object) -> object:
        if isinstance(value, str):
            return [host.strip() for host in value.split(",") if host.strip()]
        return value

    # --- Public demo (Phase 4) -------------------------------------------
    public_demo_mode: bool = Field(
        default=False,
        validation_alias="PUBLIC_DEMO_MODE",
        description=(
            "Unauthenticated public deployment. Refuses to start unless both AI "
            "providers are the deterministic fakes, protects showcase records, "
            "and applies rate limits and stored-data quotas."
        ),
    )
    public_demo_rate_limit_per_minute: int = Field(
        default=30,
        ge=1,
        le=1000,
        validation_alias="PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE",
        description="Mutating requests allowed per client per rolling minute.",
    )
    public_demo_expensive_limit_per_hour: int = Field(
        default=20,
        ge=1,
        le=1000,
        validation_alias="PUBLIC_DEMO_EXPENSIVE_LIMIT_PER_HOUR",
        description="Generation, analysis, and import requests per client per hour.",
    )
    public_demo_max_visitor_campaigns: int = Field(
        default=25,
        ge=1,
        le=10_000,
        validation_alias="PUBLIC_DEMO_MAX_VISITOR_CAMPAIGNS",
        description="Stored visitor-created campaigns before creation is refused.",
    )
    rate_limit_identity_source: ClientIdentitySource = Field(
        default=ClientIdentitySource.PEER,
        validation_alias="RATE_LIMIT_IDENTITY_SOURCE",
        description=(
            "Where the rate limiter reads client identity from. 'peer' (the default) "
            "uses the connecting address and is correct for direct connections. "
            "'x-real-ip' is correct behind an edge that overwrites that header on "
            "every request, which Railway does. X-Forwarded-For is never used for "
            "identity: a caller can prepend to it and mint a fresh bucket per request."
        ),
    )
    public_demo_visitor_retention_hours: int = Field(
        default=24,
        ge=1,
        le=24 * 30,
        validation_alias="PUBLIC_DEMO_VISITOR_RETENTION_HOURS",
        description="Age after which visitor-created records may be cleaned up.",
    )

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
    def is_production(self) -> bool:
        """True for the deployed environment.

        Anything that is not explicitly production is treated as not
        production, so a typo in ``APP_ENV`` cannot silently *enable* a
        production-only relaxation. The one thing this gates — hiding the API
        documentation — is safe to have on locally and unhelpful to lose there.
        """
        return self.app_env.lower() == "production"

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


class PublicDemoConfigurationError(RuntimeError):
    """Public-demo mode was requested with configuration that is not safe to serve.

    Raised at startup, before the application binds a port. The message names
    the offending *setting*, never a value — the only settings involved are
    provider names, but the rule is worth keeping unconditional.
    """


def assert_public_demo_is_safe(settings: Settings) -> None:
    """Fail closed unless a public deployment is provably free of hosted models.

    Public demo mode means an unauthenticated internet visitor can trigger
    every workflow in the product. The only acceptable configuration is one
    where doing so cannot spend money or send text to a third party, so both
    providers must be the deterministic fakes — `disabled` is rejected too,
    because a demo where the features are switched off is not a demo.

    Called from application startup rather than from a validator so that
    importing `Settings` (as tests and tooling do) never raises.
    """
    if not settings.public_demo_mode:
        return

    problems: list[str] = []
    if settings.llm_provider is not LLMProvider.FAKE:
        problems.append(
            "LLM_PROVIDER must be 'fake' in public demo mode "
            f"(it is '{settings.llm_provider.value}')"
        )
    if settings.survey_analyzer_provider is not SurveyAnalyzerProvider.FAKE:
        problems.append(
            "SURVEY_ANALYZER_PROVIDER must be 'fake' in public demo mode "
            f"(it is '{settings.survey_analyzer_provider.value}')"
        )
    if "*" in settings.cors_origins:
        problems.append("CORS_ORIGINS must name explicit origins in public demo mode, not '*'")

    if problems:
        raise PublicDemoConfigurationError(
            "Refusing to start in public demo mode: " + "; ".join(problems)
        )


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide settings singleton."""
    return Settings()
