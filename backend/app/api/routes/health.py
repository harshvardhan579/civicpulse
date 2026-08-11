"""Liveness and readiness endpoints.

``/health`` answers "is this process running?" and deliberately touches no
external dependency. ``/ready`` answers "can this process serve traffic?" and
therefore verifies PostgreSQL connectivity.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.db.session import DatabaseUnavailableError, get_database_check

logger = logging.getLogger(__name__)

router = APIRouter(tags=["health"])

DatabaseCheck = Annotated[Callable[[], None], Depends(get_database_check)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


class HealthResponse(BaseModel):
    """Liveness payload.

    Carries the public-demo flag because every screen already polls this
    endpoint for the connection indicator — the banner needs no request of its
    own. It is a deployment mode, not a secret.
    """

    status: Literal["ok"] = "ok"
    service: str = Field(examples=["civicpulse-api"])
    version: str = Field(examples=["0.1.0"])
    public_demo_mode: bool = Field(
        default=False,
        description="True when this deployment is the unauthenticated public demo.",
    )


class ReadinessResponse(BaseModel):
    """Readiness payload returned when every dependency is usable."""

    status: Literal["ready"] = "ready"
    database: Literal["connected"] = "connected"


class ReadinessProblem(BaseModel):
    """Readiness payload returned when a dependency is unusable.

    Intentionally free of connection strings, credentials, and driver text.
    """

    status: Literal["unavailable"] = "unavailable"
    database: Literal["unreachable"] = "unreachable"
    detail: str = Field(
        default="Database readiness check failed.",
        description="Non-sensitive summary; see server logs for diagnostics.",
    )


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Liveness probe",
    description="Reports that the API process is running. Does not touch PostgreSQL.",
)
def health(settings: SettingsDep) -> HealthResponse:
    """Return liveness information without contacting any dependency."""
    return HealthResponse(
        status="ok",
        service=settings.service_name,
        version=settings.app_version,
        public_demo_mode=settings.public_demo_mode,
    )


@router.get(
    "/ready",
    response_model=ReadinessResponse,
    summary="Readiness probe",
    description="Verifies PostgreSQL connectivity with a lightweight `SELECT 1`.",
    responses={
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "model": ReadinessProblem,
            "description": "A required dependency is unavailable.",
        }
    },
)
def ready(check_database: DatabaseCheck) -> ReadinessResponse | JSONResponse:
    """Return readiness information, degrading to HTTP 503 on database failure.

    The failure path returns an explicit ``JSONResponse`` so that the problem
    payload bypasses ``response_model`` validation for the success shape.
    """
    try:
        check_database()
    except DatabaseUnavailableError:
        # Already logged with a traceback at the point of failure; here we only
        # record that the request was rejected.
        logger.error("Readiness check rejected: database is unreachable")
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=ReadinessProblem().model_dump(),
        )

    return ReadinessResponse(status="ready", database="connected")
