"""Validation helpers and error schemas shared across Phase 1 schemas."""

from __future__ import annotations

from pydantic import BaseModel, Field


def dedupe_preserving_order(value: list[str]) -> list[str]:
    """Remove exact duplicate list entries, keeping the first occurrence's position.

    Each entry has already been trimmed, length-checked, and count-capped by
    the field's own ``StringConstraints``/``Field(max_length=...)`` before this
    runs — this handles the one list-level rule a per-item constraint cannot
    express.
    """
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in value:
        if item not in seen:
            seen.add(item)
            cleaned.append(item)
    return cleaned


class ErrorResponse(BaseModel):
    """Generic error payload for 404 / 409 / 503-style responses.

    FastAPI's ``HTTPException(status_code=..., detail=...)`` already
    serializes to this exact shape; declaring it lets OpenAPI document error
    responses instead of leaving them implicit.
    """

    detail: str = Field(examples=["Campaign not found."])
