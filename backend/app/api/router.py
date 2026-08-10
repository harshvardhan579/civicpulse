"""Aggregate router for the API.

Every route module is registered here so ``app.main`` mounts a single router.
"""

from __future__ import annotations

from fastapi import APIRouter

from app.api.routes import activity, campaigns, health, message_studio, overview, survey

api_router = APIRouter()
api_router.include_router(health.router)

v1_router = APIRouter(prefix="/api/v1")
v1_router.include_router(campaigns.router)
v1_router.include_router(activity.router)
v1_router.include_router(overview.router)
# Message Studio spans three prefixes: campaign-scoped creation and listing,
# top-level run access (so a trace can be deep-linked without a four-level
# path), and the configuration probe.
v1_router.include_router(message_studio.campaign_runs_router)
v1_router.include_router(message_studio.runs_router)
v1_router.include_router(message_studio.studio_router)
# Survey Intelligence: campaign-scoped import and listing, top-level dataset
# access so a dataset can be deep-linked, and the analyzer configuration probe.
v1_router.include_router(survey.campaign_datasets_router)
v1_router.include_router(survey.datasets_router)
v1_router.include_router(survey.survey_router)
api_router.include_router(v1_router)
