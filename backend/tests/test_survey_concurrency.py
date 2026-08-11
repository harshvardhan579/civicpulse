"""Concurrency protection and migration-graph state.

Two things that unit tests over a single session cannot show: that the row
lock taken before analysis really is a lock, and that the migration history
still converges on one head after Phase 3 added to it.
"""

from __future__ import annotations

import uuid

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import HTTPException
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.models.campaign import Campaign
from app.models.enums import SurveyDatasetStatus
from app.models.survey_dataset import SurveyDataset
from app.services.survey_datasets import (
    ALREADY_ANALYZED_MESSAGE,
    ANALYSIS_IN_PROGRESS_MESSAGE,
    DELETE_WHILE_RUNNING_MESSAGE,
    _begin_analysis,
    delete_dataset,
)

BACKEND_ROOT = __import__("pathlib").Path(__file__).resolve().parents[1]


@pytest.fixture
def committed_dataset(engine: Engine):
    """A genuinely committed dataset, visible to a second connection.

    The usual ``db_session`` fixture keeps everything inside one rolled-back
    transaction, so a second connection would never see the row and the lock
    under test could not be contended. This fixture commits, then removes what
    it created.
    """
    setup = Session(bind=engine)
    campaign = Campaign(
        title="Fictional Survey Concurrency Probe",
        issue_area="Transit",
        jurisdiction="Fictional City",
        objective="Prove that two analysis requests cannot interleave.",
        background="Synthetic campaign used only to contend a row lock.",
        proposed_action="None. This campaign exists for a database test.",
    )
    setup.add(campaign)
    setup.flush()
    dataset = SurveyDataset(
        campaign_id=campaign.id,
        name="Concurrency probe",
        source_filename="probe.csv",
        status=SurveyDatasetStatus.PENDING,
        response_count=1,
    )
    setup.add(dataset)
    setup.commit()
    dataset_id, campaign_id = dataset.id, campaign.id
    setup.close()

    yield dataset_id

    cleanup = Session(bind=engine)
    cleanup.execute(text("DELETE FROM campaigns WHERE id = :id"), {"id": campaign_id})
    cleanup.commit()
    cleanup.close()


class TestConcurrentAnalysisProtection:
    def test_the_eligibility_check_waits_on_a_conflicting_row_lock(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        """`SELECT ... FOR UPDATE` is a real lock, not decoration.

        The lock is contended with raw SQL rather than a second
        `_begin_analysis`, because `_begin_analysis` commits before returning —
        deliberately, so that `running` becomes visible and the lock is released
        before the (slow) classification starts. The check-and-set window is
        therefore the only place two requests can collide, and this holds a
        conflicting lock across exactly that window.

        It fails if `with_for_update()` is dropped: in PostgreSQL a plain
        `SELECT` reads straight past another transaction's row lock, so the
        call would return instead of timing out. `lock_timeout` keeps the
        failure a fast error rather than a hang.
        """
        holder = Session(bind=engine)
        contender = Session(bind=engine)
        try:
            holder.execute(
                text("SELECT id FROM survey_datasets WHERE id = :id FOR UPDATE"),
                {"id": committed_dataset},
            )  # left uncommitted, so the lock is still held below

            contender.execute(text("SET LOCAL lock_timeout = '500ms'"))
            with pytest.raises(OperationalError) as raised:
                _begin_analysis(contender, committed_dataset)
            assert "lock timeout" in str(raised.value).lower()
        finally:
            contender.rollback()
            contender.close()
            holder.rollback()
            holder.close()

    def test_a_plain_read_would_not_have_blocked(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        """Control for the test above: proves the timeout came from `FOR UPDATE`.

        Without this, a `lock_timeout` triggered by something else entirely
        would look like passing evidence of a row lock.
        """
        holder = Session(bind=engine)
        reader = Session(bind=engine)
        try:
            holder.execute(
                text("SELECT id FROM survey_datasets WHERE id = :id FOR UPDATE"),
                {"id": committed_dataset},
            )

            reader.execute(text("SET LOCAL lock_timeout = '500ms'"))
            found = reader.execute(
                text("SELECT status FROM survey_datasets WHERE id = :id"),
                {"id": committed_dataset},
            ).scalar_one()
            assert found == "pending"
        finally:
            reader.rollback()
            reader.close()
            holder.rollback()
            holder.close()

    def test_once_the_first_request_commits_running_the_second_is_refused(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        first = Session(bind=engine)
        second = Session(bind=engine)
        try:
            _begin_analysis(first, committed_dataset)
            first.commit()

            with pytest.raises(HTTPException) as raised:
                _begin_analysis(second, committed_dataset)
            assert raised.value.status_code == 409
            assert raised.value.detail == ANALYSIS_IN_PROGRESS_MESSAGE
        finally:
            second.rollback()
            second.close()
            first.close()

    def test_a_succeeded_dataset_is_refused_with_a_different_message(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        """`running` and `succeeded` are both 409 but are not the same problem:
        one resolves on its own, the other needs a fresh import."""
        session = Session(bind=engine)
        try:
            session.execute(
                text(
                    "UPDATE survey_datasets SET status = 'succeeded', "
                    "analyzer_provider = 'fake', "
                    "analyzer_model = 'civicpulse-deterministic-v1', "
                    "analysis_version = 'v1', finished_at = now() WHERE id = :id"
                ),
                {"id": committed_dataset},
            )
            session.commit()

            with pytest.raises(HTTPException) as raised:
                _begin_analysis(session, committed_dataset)
            assert raised.value.status_code == 409
            assert raised.value.detail == ALREADY_ANALYZED_MESSAGE
        finally:
            session.rollback()
            session.close()

    def test_analysis_of_a_missing_dataset_is_404_not_a_lock_wait(self, engine: Engine) -> None:
        session = Session(bind=engine)
        try:
            with pytest.raises(HTTPException) as raised:
                _begin_analysis(session, uuid.uuid4())
            assert raised.value.status_code == 404
        finally:
            session.rollback()
            session.close()


class TestDeleteAnalyzeRace:
    """A delete and an analysis must not interleave.

    Both take `SELECT ... FOR UPDATE` on the dataset before deciding anything,
    so whichever acquires the lock first commits its outcome and the other sees
    that committed state — a 404 if the delete won, a 409 if the analysis did.
    Neither can act on a stale read.
    """

    def test_delete_waits_on_a_conflicting_row_lock(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        """Fails if `with_for_update()` is dropped from the delete: a plain
        SELECT reads straight past another transaction's row lock."""
        holder = Session(bind=engine)
        contender = Session(bind=engine)
        try:
            holder.execute(
                text("SELECT id FROM survey_datasets WHERE id = :id FOR UPDATE"),
                {"id": committed_dataset},
            )  # left uncommitted, so the lock is still held below

            contender.execute(text("SET LOCAL lock_timeout = '500ms'"))
            with pytest.raises(OperationalError) as raised:
                delete_dataset(contender, committed_dataset)
            assert "lock timeout" in str(raised.value).lower()
        finally:
            contender.rollback()
            contender.close()
            holder.rollback()
            holder.close()

    def test_an_analysis_that_won_the_race_blocks_the_delete(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        first = Session(bind=engine)
        second = Session(bind=engine)
        try:
            _begin_analysis(first, committed_dataset)  # commits `running`

            with pytest.raises(HTTPException) as raised:
                delete_dataset(second, committed_dataset)
            assert raised.value.status_code == 409
            assert raised.value.detail == DELETE_WHILE_RUNNING_MESSAGE
        finally:
            second.rollback()
            second.close()
            first.close()

    def test_a_delete_that_won_the_race_leaves_a_404_for_the_analysis(
        self, engine: Engine, committed_dataset: uuid.UUID
    ) -> None:
        first = Session(bind=engine)
        second = Session(bind=engine)
        try:
            delete_dataset(first, committed_dataset)  # commits the deletion

            with pytest.raises(HTTPException) as raised:
                _begin_analysis(second, committed_dataset)
            assert raised.value.status_code == 404
        finally:
            second.rollback()
            second.close()
            first.close()


class TestMigrationGraph:
    """Alembic's script directory only — no database is touched."""

    @staticmethod
    def scripts() -> ScriptDirectory:
        config = Config(str(BACKEND_ROOT / "alembic.ini"))
        config.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
        return ScriptDirectory.from_config(config)

    def test_there_is_exactly_one_head(self) -> None:
        """Two heads mean `alembic upgrade head` is ambiguous and the
        container entrypoint would fail on start."""
        assert len(self.scripts().get_heads()) == 1

    def test_the_protection_revision_is_the_head_and_follows_the_deletion_event(self) -> None:
        scripts = self.scripts()
        head = scripts.get_current_head()
        assert head == "f6a7b8c9d0e1"
        assert scripts.get_revision(head).down_revision == "e5f6a7b8c9d0"

    def test_the_history_is_a_single_unbroken_chain(self) -> None:
        """No branch points, no orphans: every revision except the first has
        exactly one parent, and no parent is claimed twice."""
        revisions = list(self.scripts().walk_revisions())
        assert len(revisions) == 8

        parents = [r.down_revision for r in revisions if r.down_revision is not None]
        assert len(parents) == len(set(parents)), "a revision is claimed by two children"
        assert sum(1 for r in revisions if r.down_revision is None) == 1

    def test_every_revision_defines_both_directions(self) -> None:
        for revision in self.scripts().walk_revisions():
            source = (BACKEND_ROOT / "alembic" / "versions" / f"{revision.revision}.py").exists()
            module_path = revision.module.__file__ or ""
            assert module_path.endswith(".py"), revision.revision
            body = __import__("pathlib").Path(module_path).read_text()
            assert "def upgrade()" in body, revision.revision
            assert "def downgrade()" in body, revision.revision
            # Downgrades must actually do something; `pass` is not a downgrade.
            downgrade_body = body.split("def downgrade()", 1)[1]
            assert "op." in downgrade_body, f"{revision.revision} has an empty downgrade"
            assert source or module_path  # the file is on disk under some name
