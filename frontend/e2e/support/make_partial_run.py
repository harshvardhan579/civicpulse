"""Create one retry-eligible `partial` message run for browser acceptance.

Runs inside the backend container against the development database. It calls
the *production* service (`message_runs.create_run`) with the repository's own
test double — `FakeMessageProvider(fail_stage="critique")`, the same
construction `backend/tests/test_message_runs_api.py` uses — so the resulting
row is produced by the real workflow and the real persistence path. No
production code is modified and no SQL is issued by hand.

The run is written under a campaign identified by its exact title, so deleting
that campaign afterwards removes this run, its variants and its retry children
through the real cascade.

Usage: python make_partial_run.py "<exact campaign title>"
"""

from __future__ import annotations

import sys

from sqlalchemy import select

from app.ai.fake_provider import FakeMessageProvider
from app.db.session import get_sessionmaker
from app.models.campaign import Campaign
from app.schemas.message_run import MessageRunCreate
from app.services import message_runs


def main() -> int:
    title = sys.argv[1]
    with get_sessionmaker()() as db:
        campaign = db.scalar(select(Campaign).where(Campaign.title == title))
        if campaign is None:
            print(f"ERROR: no campaign titled {title!r}", file=sys.stderr)
            return 1

        segment_ids = [segment.id for segment in campaign.segments][:2]
        if not segment_ids:
            print("ERROR: campaign has no segments", file=sys.stderr)
            return 1

        payload = MessageRunCreate(
            segment_ids=segment_ids,
            channel="community_update",
            objective="explain_proposal",
            variants_per_segment=2,
            guidance="Synthetic guidance for a fictional acceptance fixture.",
        )
        # Critique fails, so generation's variants survive and the run lands
        # `partial` — retry-eligible, with reviewable variants.
        run = message_runs.create_run(
            db, campaign, payload, FakeMessageProvider(fail_stage="critique")
        )
        stored = message_runs.get_run_or_404(db, run.id)
        print(f"{stored.id} {stored.status.value} {len(stored.variants)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
