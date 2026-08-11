"""In-process rate limiting for the unauthenticated public demo.

**What this is.** A fixed-window counter per client, held in this process's
memory, applied only to state-changing requests and only when
``PUBLIC_DEMO_MODE`` is on. It exists to keep a public portfolio deployment
from being trivially filled with junk or spun in a loop — not to stop a
determined attacker.

**What it is not.**

- *Not distributed.* Counters live in one process. Two backend replicas would
  each allow the full quota, and a restart clears every counter. The deployment
  is therefore configured for a single replica; adding a second one means
  moving this state to a shared store, which is a deliberate future decision
  rather than an accident.
- *Not authentication.* Client identity here is a network address, which is
  shared by everyone behind a NAT and trivially varied by anyone with a pool of
  addresses.

**Client identity behind a proxy.** Railway terminates TLS and forwards, so
``request.client.host`` is the proxy, not the visitor; the visitor's address is
the *first* entry of ``X-Forwarded-For``. That header is attacker-controlled
for a direct connection, so it is used only when the immediate peer is
trusted — otherwise a visitor could spoof a fresh identity per request and the
limiter would do nothing. Trust is expressed by ``TRUSTED_PROXY_HOPS``: 0 (the
default) means ignore the header entirely.

Memory is bounded: at most ``_MAX_TRACKED_CLIENTS`` windows are retained, and
expired windows are dropped on write. A flood of distinct addresses evicts the
oldest entries rather than growing without limit.
"""

from __future__ import annotations

import logging
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.config import Settings

logger = logging.getLogger(__name__)

MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

#: Bound on retained windows. Reached only under a distinct-address flood, and
#: the eviction below is what keeps that flood from becoming a memory leak.
_MAX_TRACKED_CLIENTS = 10_000

#: Paths whose work is disproportionately expensive: they run the workflow,
#: the classifier, or a full CSV parse. Matched as a suffix so the campaign id
#: in the middle of the path does not matter.
_EXPENSIVE_SUFFIXES = ("/message-runs", "/survey-datasets", "/analyze", "/retry")

RATE_LIMITED_MESSAGE = (
    "This public demo limits how often it can be changed. Please wait a moment and try again."
)


@dataclass
class _Window:
    """One fixed window's counter.

    ``length`` is stored per window, not passed in at eviction time. Without
    it, eviction judged every entry by the *calling* bucket's length: an
    ordinary 60-second check would delete the 3600-second expensive counters,
    so the hourly limit could be reset by waiting a minute and making any
    cheap mutation.
    """

    started_at: float
    count: int
    length: float


class FixedWindowLimiter:
    """Fixed-window counters keyed by (client, bucket).

    The clock is injected so tests can advance time deterministically instead
    of sleeping — a limiter tested with `sleep` is a slow test that still only
    proves one timing.
    """

    def __init__(self, *, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.monotonic
        self._windows: OrderedDict[tuple[str, str], _Window] = OrderedDict()

    def check(self, client: str, bucket: str, *, limit: int, window_seconds: float) -> float | None:
        """Record a hit. Returns ``None`` if allowed, else seconds to wait."""
        now = self._clock()
        key = (client, bucket)

        window = self._windows.get(key)
        if window is None or now - window.started_at >= window_seconds:
            self._windows[key] = _Window(started_at=now, count=1, length=window_seconds)
            self._windows.move_to_end(key)
            self._evict(now)
            return None

        if window.count >= limit:
            self._windows.move_to_end(key)
            return max(1.0, window_seconds - (now - window.started_at))

        window.count += 1
        self._windows.move_to_end(key)
        return None

    def _evict(self, now: float) -> None:
        """Drop expired windows, then oldest-first if still over the bound.

        Each window is judged against its own length, so a short-window bucket
        can never evict a long-window one.
        """
        expired = [
            key for key, window in self._windows.items() if now - window.started_at >= window.length
        ]
        for key in expired:
            del self._windows[key]

        while len(self._windows) > _MAX_TRACKED_CLIENTS:
            self._windows.popitem(last=False)

    @property
    def tracked(self) -> int:
        """Number of retained windows. Asserted on by the memory-bound test."""
        return len(self._windows)


def client_identity(request: Request, *, trusted_proxy_hops: int) -> str:
    """Best-effort identity for rate limiting. Never used for authorization.

    With ``trusted_proxy_hops == 0`` the header is ignored entirely, because a
    client talking directly to this process controls it completely.
    """
    if trusted_proxy_hops > 0:
        forwarded = request.headers.get("x-forwarded-for", "")
        hops = [hop.strip() for hop in forwarded.split(",") if hop.strip()]
        if hops:
            # The left-most entry is the original client. Counting in from the
            # right instead looks more cautious — those entries are the ones our
            # own proxies appended, so a client cannot forge them — but it does
            # not survive contact with a real edge: Railway terminates TLS on a
            # rotating fleet, so the right-most entry differs from request to
            # request and every request lands in a bucket of its own. Measured
            # against the deployment, 40 requests in 11 seconds were all
            # allowed through a limit of 30 per minute.
            #
            # So we take the client entry and accept that a caller who sets the
            # header can pick their own bucket. That is the weaker guarantee,
            # but it is a real one: it bounds accidental hammering and casual
            # abuse, which is what this limiter is for. It was never a defence
            # against a determined attacker, and the hard bound on what a
            # visitor can leave behind is the database-backed quota in
            # app.services.protection, which no header can influence.
            return hops[0]

    return request.client.host if request.client else "unknown"


class PublicDemoRateLimitMiddleware(BaseHTTPMiddleware):
    """Throttle mutating requests in public demo mode.

    Reads are never limited: browsing the showcase is the point of the demo,
    and a read cannot grow stored data. ``OPTIONS`` is never limited either —
    a throttled preflight surfaces to a browser as an unexplained CORS error
    rather than as the 429 it actually is.
    """

    def __init__(self, app, *, settings: Settings, clock: Callable[[], float] | None = None):
        super().__init__(app)
        self._settings = settings
        self._limiter = FixedWindowLimiter(clock=clock)

    async def dispatch(self, request: Request, call_next) -> Response:
        if request.method not in MUTATING_METHODS:
            return await call_next(request)

        client = client_identity(request, trusted_proxy_hops=self._settings.trusted_proxy_hops)
        path = request.url.path.rstrip("/")

        checks = [("mutations", self._settings.public_demo_rate_limit_per_minute, 60.0)]
        if any(path.endswith(suffix) for suffix in _EXPENSIVE_SUFFIXES):
            checks.append(
                ("expensive", self._settings.public_demo_expensive_limit_per_hour, 3600.0)
            )

        for bucket, limit, window in checks:
            retry_after = self._limiter.check(client, bucket, limit=limit, window_seconds=window)
            if retry_after is not None:
                # The client identity is deliberately absent from the log line
                # and from the response: it is an address, and this is a
                # public demo, not an access log.
                logger.warning(
                    "Public demo rate limit hit (bucket=%s, method=%s)", bucket, request.method
                )
                return JSONResponse(
                    status_code=429,
                    content={"detail": RATE_LIMITED_MESSAGE},
                    headers={"Retry-After": str(int(retry_after))},
                )

        return await call_next(request)
