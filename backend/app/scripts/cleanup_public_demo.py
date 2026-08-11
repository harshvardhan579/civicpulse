"""Remove temporary visitor-created records from a public demo.

Usage::

    python -m app.scripts.cleanup_public_demo                 # dry run
    python -m app.scripts.cleanup_public_demo --confirm       # actually delete
    python -m app.scripts.cleanup_public_demo --older-than 6 --confirm

**Dry run is the default.** Nothing is deleted unless ``--confirm`` is passed.

Scope is defined *positively*, never by exclusion: a campaign is deleted only
when ``protection == 'visitor'`` — a marker written at creation time, in
public-demo mode, on a campaign a visitor made. Ordinary local records carry
``none`` and are untouchable here no matter how old they are; that distinction
is the whole reason the column has three values instead of a boolean. Showcase
records carry ``showcase`` and are equally out of scope.

Deleting a campaign cascades to its segments, message runs, variants, survey
datasets, and responses, so this removes a visitor's whole graph without
touching anyone else's.
"""

from __future__ import annotations

import argparse
import logging
import sys
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_sessionmaker
from app.models.campaign import Campaign
from app.models.enums import CampaignProtection

logger = logging.getLogger(__name__)


def find_expired_visitor_campaigns(
    db: Session, *, older_than_hours: int, now: datetime | None = None
) -> list[Campaign]:
    """Visitor campaigns older than the threshold, and nothing else.

    Both conditions are required. The protection filter is what makes this
    safe; the age filter is what keeps a cleanup from deleting the campaign a
    visitor is using right now.
    """
    now = now or datetime.now(UTC)
    cutoff = now - timedelta(hours=older_than_hours)
    return list(
        db.scalars(
            select(Campaign)
            .where(Campaign.protection == CampaignProtection.VISITOR)
            .where(Campaign.created_at < cutoff)
            .order_by(Campaign.created_at)
        ).all()
    )


def cleanup(
    db: Session,
    *,
    older_than_hours: int,
    confirm: bool,
    now: datetime | None = None,
) -> dict[str, int]:
    """Delete expired visitor campaigns, or report what would be deleted.

    One transaction: either every selected campaign goes, or none does.
    """
    candidates = find_expired_visitor_campaigns(db, older_than_hours=older_than_hours, now=now)
    result = {"matched": len(candidates), "deleted": 0}

    if not confirm or not candidates:
        return result

    for campaign in candidates:
        db.delete(campaign)
    db.commit()
    result["deleted"] = len(candidates)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Remove temporary visitor-created public-demo campaigns."
    )
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Actually delete. Without this the command only reports.",
    )
    parser.add_argument(
        "--older-than",
        type=int,
        default=None,
        metavar="HOURS",
        help="Age threshold in hours (default: PUBLIC_DEMO_VISITOR_RETENTION_HOURS).",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    settings: Settings = get_settings()
    # `is not None`, not `or`: --older-than 0 is a legitimate request to
    # clean everything, and `or` would silently substitute the default.
    hours = (
        args.older_than
        if args.older_than is not None
        else settings.public_demo_visitor_retention_hours
    )

    with get_sessionmaker()() as session:
        result = cleanup(session, older_than_hours=hours, confirm=args.confirm)

    # Counts only. No campaign titles, no message text, no survey responses.
    if args.confirm:
        logger.info(
            "Cleanup complete: %d visitor campaign(s) older than %dh deleted.",
            result["deleted"],
            hours,
        )
    else:
        logger.info(
            "Dry run: %d visitor campaign(s) older than %dh would be deleted. "
            "Re-run with --confirm to delete them.",
            result["matched"],
            hours,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
