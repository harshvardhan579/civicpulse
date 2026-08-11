"""CivicPulse API application entrypoint."""

from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.router import api_router
from app.core.config import Settings, assert_public_demo_is_safe, get_settings
from app.core.rate_limit import PublicDemoRateLimitMiddleware

logger = logging.getLogger(__name__)


def configure_logging(settings: Settings) -> None:
    """Configure stdlib logging once, at process start."""
    logging.basicConfig(
        level=settings.log_level.upper(),
        format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
        force=True,
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build and configure the FastAPI application."""
    settings = settings or get_settings()
    configure_logging(settings)

    # Before anything else, and before a port is bound: a public deployment
    # that could reach a paid or hosted model must not start at all.
    assert_public_demo_is_safe(settings)

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        summary="Message & Survey Intelligence API",
        description=(
            "CivicPulse: a persistent campaign workspace plus the AI Message Studio "
            "(generate → critique → at most one bounded revision → human review). "
            "All campaign, audience-segment, and generated-message data in this "
            "project is fictional and synthetic. No message is ever sent, published, "
            "or represented as real campaign material, and no real voter data is used."
        ),
        # The deployed API is unauthenticated, so its schema is a map of every
        # mutation a stranger can call. Publishing that map is not what makes
        # the API reachable — the protection rules in the service layer are the
        # thing standing between a visitor and the showcase, and they do not
        # care whether /docs is served. Hiding it removes a convenience, not a
        # control, and is worth doing for exactly that much.
        #
        # `openapi_url=None` is what actually disables it: both interfaces are
        # rendered from that schema and 404 without it. The other two are set
        # anyway so the intent survives someone re-enabling the schema.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None if settings.is_production else "/redoc",
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    # Middleware runs in reverse registration order, so the rate limiter is
    # added first and therefore runs *innermost* — after CORS has answered the
    # preflight. Rate-limiting an OPTIONS preflight would make a throttled
    # browser see an opaque CORS failure instead of a 429 it can explain.
    if settings.public_demo_mode:
        app.add_middleware(PublicDemoRateLimitMiddleware, settings=settings)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        # Never true. With credentials enabled a wildcard origin is illegal and
        # every origin becomes a trust decision; this API has no cookies or
        # sessions to send, so it stays off.
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    # Outermost: a request for an unexpected Host is rejected before any other
    # middleware spends work on it.
    if settings.trusted_hosts != ["*"]:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.trusted_hosts)

    app.include_router(api_router)

    logger.info(
        "%s v%s initialised (env=%s, public_demo=%s, llm=%s, analyzer=%s, cors_origins=%s)",
        settings.app_name,
        settings.app_version,
        settings.app_env,
        settings.public_demo_mode,
        # Provider *names* only. No key, no prefix, no length — the config
        # endpoint has the same rule.
        settings.llm_provider.value,
        settings.survey_analyzer_provider.value,
        settings.cors_origins,
    )
    return app


app = create_app()
