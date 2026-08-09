"""Safety tests for the test-database schema reset.

``_reset_test_schema`` executes ``DROP SCHEMA public CASCADE``. Pointed at the
wrong database it would destroy real data, so the name check must refuse
**before a connection is opened**.

Nothing here connects to or drops anything: the guard is exercised through
``assert_is_disposable_test_database`` and through a stub engine whose URL
carries only a name. A safety check that can only be tested by actually
dropping a schema is a safety check nobody will test.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from tests.conftest import _reset_test_schema, assert_is_disposable_test_database


class _ExplodingEngine:
    """Stands in for an Engine. Connecting is a test failure by construction."""

    def __init__(self, database: str | None) -> None:
        self.url = SimpleNamespace(database=database)

    def connect(self):  # pragma: no cover - reaching this is the failure
        raise AssertionError(
            "the guard must refuse before any connection is opened; "
            "reaching connect() means a real database could have been dropped"
        )


@pytest.mark.parametrize(
    ("database_name", "why"),
    [
        ("civicpulse", "the development database"),
        ("production", "an obviously real database"),
        ("civicpulse_prod", "a production-suffixed database"),
        ("", "an empty name"),
        (None, "a missing name"),
        ("test", "the word 'test' alone, without the suffix convention"),
        ("civicpulse_testing", "a near-miss that does not end in _test"),
        ("_test_civicpulse", "the suffix in the wrong position"),
    ],
)
def test_the_guard_refuses_any_non_test_database(database_name: str | None, why: str) -> None:
    with pytest.raises(RuntimeError, match="Refusing to reset schema"):
        assert_is_disposable_test_database(database_name)


@pytest.mark.parametrize("database_name", ["civicpulse_test", "anything_test", "a_test"])
def test_the_guard_permits_a_dedicated_test_database(database_name: str) -> None:
    assert assert_is_disposable_test_database(database_name) is None


def test_reset_refuses_before_connecting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The whole point: no SQL is attempted against a wrongly-named database."""
    engine = _ExplodingEngine("civicpulse")

    with pytest.raises(RuntimeError, match="Refusing to reset schema"):
        _reset_test_schema(engine)  # type: ignore[arg-type]


def test_reset_reaches_connect_only_for_a_test_database() -> None:
    """A correctly named database gets past the guard.

    Proven by the stub raising its own AssertionError from ``connect()`` — the
    guard passed, and no real database was involved.
    """
    engine = _ExplodingEngine("civicpulse_test")

    with pytest.raises(AssertionError, match="reaching connect"):
        _reset_test_schema(engine)  # type: ignore[arg-type]
