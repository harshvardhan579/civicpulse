"""Aggregate router for the API.

Every route module is registered here so ``app.main`` mounts a single router.
"""

from __future__ import annotations

from fastapi import APIRouter

from app.api.routes import activity, campaigns, health, overview

api_router = APIRouter()
api_router.include_router(health.router)

v1_router = APIRouter(prefix="/api/v1")
v1_router.include_router(campaigns.router)
v1_router.include_router(activity.router)
v1_router.include_router(overview.router)
api_router.include_router(v1_router)
