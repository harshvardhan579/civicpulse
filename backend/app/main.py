"""CivicPulse API application entrypoint."""

from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import Settings, get_settings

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
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    app.include_router(api_router)

    logger.info(
        "%s v%s initialised (env=%s, cors_origins=%s)",
        settings.app_name,
        settings.app_version,
        settings.app_env,
        settings.cors_origins,
    )
    return app


app = create_app()
