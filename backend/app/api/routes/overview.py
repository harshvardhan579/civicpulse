"""Workspace overview endpoint."""

from __future__ import annotations

from fastapi import APIRouter

from app.db.session import SessionDep
from app.schemas.overview import OverviewResponse
from app.services.overview import get_overview as get_overview_service

router = APIRouter(prefix="/overview", tags=["overview"])


@router.get(
    "",
    response_model=OverviewResponse,
    summary="Database-derived workspace counts and recent items",
)
def get_overview(db: SessionDep) -> OverviewResponse:
    return get_overview_service(db)
