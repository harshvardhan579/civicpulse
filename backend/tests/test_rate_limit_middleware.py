"""The rate limiter's boundary, measured through the real middleware.

Phase 4A's manual evidence showed only 21 requests allowed before a 429, which
looks like an off-by-nine against a limit of 30. It was not a defect: the smoke
script had already run against that same process and consumed nine mutations
of the same one-minute window. These tests start from a fresh limiter every
time and assert the exact boundary, so the number can never again have to be
explained after the fact.
"""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.rate_limit import PublicDemoRateLimitMiddleware


class Clock:
    """A hand-wound clock, so windows advance without sleeping."""

    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


def build_app(clock: Clock, **overrides) -> FastAPI:
    """A minimal app carrying only the middleware under test."""
    settings = Settings(
        PUBLIC_DEMO_MODE=True,
        LLM_PROVIDER="fake",
        SURVEY_ANALYZER_PROVIDER="fake",
        CORS_ORIGINS="https://demo.example",
        **overrides,
    )
    app = FastAPI()
    app.add_middleware(PublicDemoRateLimitMiddleware, settings=settings, clock=clock)

    @app.get("/api/v1/campaigns")
    def read() -> dict:
        return {"ok": True}

    @app.post("/api/v1/campaigns")
    def mutate() -> dict:
        return {"ok": True}

    @app.post("/api/v1/campaigns/{campaign_id}/message-runs")
    def expensive(campaign_id: str) -> dict:
        return {"ok": True}

    @app.api_route("/api/v1/campaigns", methods=["OPTIONS"])
    def preflight() -> dict:
        return {"ok": True}

    return app


@pytest.fixture
def clock() -> Clock:
    return Clock()


class TestOrdinaryMutationBoundary:
    def test_exactly_thirty_are_allowed_and_the_thirty_first_is_refused(self, clock: Clock) -> None:
        """The documented limit, from a fresh limiter, with nothing consumed."""
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=30))

        codes = [client.post("/api/v1/campaigns").status_code for _ in range(31)]

        assert codes[:30] == [200] * 30
        assert codes[30] == 429

    def test_the_refusal_carries_a_usable_retry_after(self, clock: Clock) -> None:
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=2))
        client.post("/api/v1/campaigns")
        client.post("/api/v1/campaigns")

        refused = client.post("/api/v1/campaigns")

        assert refused.status_code == 429
        retry_after = refused.headers["Retry-After"]
        assert retry_after.isdigit()
        assert 1 <= int(retry_after) <= 60

    def test_the_refusal_body_carries_no_sensitive_detail(self, clock: Clock) -> None:
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1))
        client.post("/api/v1/campaigns")

        body = client.post("/api/v1/campaigns").json()

        assert "detail" in body
        # No address, no header echo, no internal counter.
        assert "testclient" not in str(body)
        assert "x-forwarded" not in str(body).lower()

    def test_the_window_reopens_after_sixty_seconds(self, clock: Clock) -> None:
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=2))
        client.post("/api/v1/campaigns")
        client.post("/api/v1/campaigns")
        assert client.post("/api/v1/campaigns").status_code == 429

        clock.advance(61)

        assert client.post("/api/v1/campaigns").status_code == 200

    def test_the_whole_contract_in_one_sequence(self, clock: Clock) -> None:
        """The complete documented behaviour, under the production identity
        source, from a fresh limiter and one isolated caller.

        Written as a single sequence because the interesting claims are about
        *order*: that the refusal starts at 31 and not 30 or 32, that it does
        not flap back to 200 for the rest of the window, and that the window
        genuinely reopens rather than the counter merely drifting.
        """
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=30,
                RATE_LIMIT_IDENTITY_SOURCE="x-real-ip",
            )
        )
        caller = {"X-Real-IP": "198.51.100.7"}

        codes = [client.post("/api/v1/campaigns", headers=caller).status_code for _ in range(40)]

        assert codes == [200] * 30 + [429] * 10
        assert codes.index(429) == 30, "request 31 (0-indexed 30) is the first refusal"

        refused = client.post("/api/v1/campaigns", headers=caller)
        assert refused.status_code == 429
        assert 1 <= int(refused.headers["Retry-After"]) <= 60

        # Still inside the window: the refusal holds rather than flapping.
        clock.advance(59)
        assert client.post("/api/v1/campaigns", headers=caller).status_code == 429

        # Past it: a full fresh allowance, not a single grudging request.
        clock.advance(2)
        reopened = [client.post("/api/v1/campaigns", headers=caller).status_code for _ in range(31)]
        assert reopened == [200] * 30 + [429]

    def test_a_partly_consumed_window_allows_only_the_remainder(self, clock: Clock) -> None:
        """This is exactly what produced the 21-allowed figure in the Phase 4A
        evidence: nine mutations had already been spent in the same window."""
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=30))
        for _ in range(9):
            client.post("/api/v1/campaigns")

        codes = [client.post("/api/v1/campaigns").status_code for _ in range(22)]

        assert codes.count(200) == 21
        assert codes[21] == 429


class TestReadsAndPreflightAreNeverLimited:
    def test_reads_continue_while_mutations_are_refused(self, clock: Clock) -> None:
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1))
        client.post("/api/v1/campaigns")
        assert client.post("/api/v1/campaigns").status_code == 429

        for _ in range(50):
            assert client.get("/api/v1/campaigns").status_code == 200

    def test_options_is_never_limited(self, clock: Clock) -> None:
        """A throttled preflight reaches a browser as an opaque CORS failure
        rather than the 429 it actually is."""
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1))
        client.post("/api/v1/campaigns")

        for _ in range(20):
            assert client.options("/api/v1/campaigns").status_code == 200


class TestExpensiveBucket:
    def test_expensive_work_has_its_own_hourly_boundary(self, clock: Clock) -> None:
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1000,
                PUBLIC_DEMO_EXPENSIVE_LIMIT_PER_HOUR=20,
            )
        )

        codes = [client.post("/api/v1/campaigns/abc/message-runs").status_code for _ in range(21)]

        assert codes[:20] == [200] * 20
        assert codes[20] == 429

    def test_the_expensive_window_is_an_hour_not_a_minute(self, clock: Clock) -> None:
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1000,
                PUBLIC_DEMO_EXPENSIVE_LIMIT_PER_HOUR=1,
            )
        )
        client.post("/api/v1/campaigns/abc/message-runs")
        assert client.post("/api/v1/campaigns/abc/message-runs").status_code == 429

        clock.advance(120)  # a minute would be enough for the other bucket
        assert client.post("/api/v1/campaigns/abc/message-runs").status_code == 429

        clock.advance(3600)
        assert client.post("/api/v1/campaigns/abc/message-runs").status_code == 200

    def test_an_ordinary_mutation_is_unaffected_by_the_expensive_bucket(self, clock: Clock) -> None:
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1000,
                PUBLIC_DEMO_EXPENSIVE_LIMIT_PER_HOUR=1,
            )
        )
        client.post("/api/v1/campaigns/abc/message-runs")
        assert client.post("/api/v1/campaigns/abc/message-runs").status_code == 429

        assert client.post("/api/v1/campaigns").status_code == 200


class TestClientIdentityThroughTheMiddleware:
    def test_a_spoofed_forwarded_header_cannot_reset_the_window(self, clock: Clock) -> None:
        """On the `peer` default, varying X-Forwarded-For must not mint a fresh
        identity — otherwise the limiter is decorative."""
        client = TestClient(build_app(clock, PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=3))

        codes = [
            client.post(
                "/api/v1/campaigns", headers={"X-Forwarded-For": f"9.9.9.{index}"}
            ).status_code
            for index in range(5)
        ]

        assert codes == [200, 200, 200, 429, 429]

    def test_the_edge_header_separates_real_clients(self, clock: Clock) -> None:
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=1,
                RATE_LIMIT_IDENTITY_SOURCE="x-real-ip",
            )
        )

        first = client.post("/api/v1/campaigns", headers={"X-Real-IP": "1.1.1.1"})
        repeat = client.post("/api/v1/campaigns", headers={"X-Real-IP": "1.1.1.1"})
        other = client.post("/api/v1/campaigns", headers={"X-Real-IP": "2.2.2.2"})

        assert first.status_code == 200
        assert repeat.status_code == 429
        assert other.status_code == 200

    def test_a_forged_forwarded_header_cannot_reset_the_window(self, clock: Clock) -> None:
        """Configured as production is. X-Forwarded-For is not identity, so
        varying it every request buys nothing."""
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=3,
                RATE_LIMIT_IDENTITY_SOURCE="x-real-ip",
            )
        )

        codes = [
            client.post(
                "/api/v1/campaigns",
                headers={"X-Real-IP": "1.1.1.1", "X-Forwarded-For": f"9.9.9.{index}"},
            ).status_code
            for index in range(5)
        ]

        assert codes == [200, 200, 200, 429, 429]

    def test_callers_with_no_usable_identity_share_one_window(self, clock: Clock) -> None:
        """The conservative failure: a caller who strips or mangles the header
        is throttled alongside every other such caller, not given a fresh
        bucket each time."""
        client = TestClient(
            build_app(
                clock,
                PUBLIC_DEMO_RATE_LIMIT_PER_MINUTE=3,
                RATE_LIMIT_IDENTITY_SOURCE="x-real-ip",
            )
        )

        codes = [
            client.post("/api/v1/campaigns", headers={"X-Real-IP": f"garbage-{index}"}).status_code
            for index in range(5)
        ]

        assert codes == [200, 200, 200, 429, 429]


class TestLimiterIsInertOutsidePublicDemoMode:
    def test_no_middleware_means_no_limit(self, clock: Clock) -> None:
        """Local development registers the middleware at all only in demo mode;
        this asserts the app-level behaviour rather than the middleware's."""
        from app.main import create_app

        app = create_app(Settings(LLM_PROVIDER="fake", SURVEY_ANALYZER_PROVIDER="fake"))
        assert not any(
            middleware.cls is PublicDemoRateLimitMiddleware for middleware in app.user_middleware
        )

    def test_demo_mode_installs_it(self) -> None:
        from app.main import create_app

        app = create_app(
            Settings(
                PUBLIC_DEMO_MODE=True,
                LLM_PROVIDER="fake",
                SURVEY_ANALYZER_PROVIDER="fake",
                CORS_ORIGINS="https://demo.example",
            )
        )
        assert any(
            middleware.cls is PublicDemoRateLimitMiddleware for middleware in app.user_middleware
        )
