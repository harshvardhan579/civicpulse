"""Shared helper for turning database integrity failures into safe API errors."""

from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session


def commit_or_conflict(db: Session, message: str) -> None:
    """Commit the current transaction, translating a race-condition uniqueness
    violation into HTTP 409 instead of leaking SQL, constraint names, or driver
    text to the client.

    The common case (a duplicate name submitted directly) is already caught
    earlier by an explicit pre-check and never reaches this except clause —
    this exists for the narrow window between that check and the commit.
    """
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, message) from exc
