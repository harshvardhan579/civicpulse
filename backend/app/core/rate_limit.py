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
``request.client.host`` is the edge, not the visitor — and the edge is a
rotating fleet, so it is not even a stable edge. ``X-Forwarded-For`` cannot fix
this: its client entry is a value the caller prepends, and any entry counted in
from the right changes per request for the same rotating-fleet reason. So
identity comes from one header the edge is known to *overwrite* on every
request, ``X-Real-IP``, and which header that is comes from
``RATE_LIMIT_IDENTITY_SOURCE`` rather than being inferred. When it is absent,
duplicated, or not a single valid address, the request falls into one shared
unknown bucket — being throttled alongside strangers is the safe failure, being
handed a private bucket is not.

Memory is bounded: at most ``_MAX_TRACKED_CLIENTS`` windows are retained, and
expired windows are dropped on write. A flood of distinct addresses evicts the
oldest entries rather than growing without limit.
"""

from __future__ import annotations

import ipaddress
import logging
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.config import ClientIdentitySource, Settings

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


#: The bucket every request falls into when identity cannot be established.
#: Shared on purpose. It is the conservative direction: callers we cannot tell
#: apart are throttled *together*, so a missing or malformed header costs a
#: caller their own quota instead of buying them an unlimited supply of fresh
#: ones. A flood of such requests also cannot grow the window table.
UNKNOWN_CLIENT = "unknown"


def normalise_address(raw: str) -> str | None:
    """Return a canonical IP string, or ``None`` if this is not one address.

    Canonicalising matters because the window table is keyed on this string:
    ``::1``, ``0:0:0:0:0:0:0:1`` and ``[::1]`` are one caller, and without
    normalisation they would be three buckets. Anything that is not exactly
    one valid address — empty, a comma-joined list, a hostname, a port on its
    own — is rejected rather than guessed at.
    """
    candidate = raw.strip()
    if not candidate or "," in candidate:
        return None

    # ``[2001:db8::1]:443`` — a bracketed literal, optionally with a port.
    if candidate.startswith("[") and "]" in candidate:
        candidate = candidate[1 : candidate.index("]")]

    try:
        return ipaddress.ip_address(candidate).compressed
    except ValueError:
        return None


def client_identity(request: Request, *, source: ClientIdentitySource) -> str:
    """Best-effort identity for rate limiting. Never used for authorization.

    ``X-Forwarded-For`` is deliberately not consulted. It is a list a caller
    can prepend to, so keying on its client entry lets anyone mint a fresh
    bucket per request; keying on an entry counted in from the right instead
    breaks on an edge that terminates TLS from a rotating fleet, because that
    entry then differs per request and the limiter never binds. Neither end of
    that header is both stable and unforgeable, so identity comes from a single
    header the edge is known to *overwrite*, named explicitly by configuration.
    """
    if source is ClientIdentitySource.X_REAL_IP:
        # Exactly one header, or nothing. An edge that overwrites sends one; two
        # means something upstream passed a caller's copy through, and we can no
        # longer tell which is which.
        values = request.headers.getlist("x-real-ip")
        if len(values) != 1:
            return UNKNOWN_CLIENT
        return normalise_address(values[0]) or UNKNOWN_CLIENT

    peer = request.client.host if request.client else ""
    return normalise_address(peer) or UNKNOWN_CLIENT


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

        client = client_identity(request, source=self._settings.rate_limit_identity_source)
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
