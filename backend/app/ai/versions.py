"""Prompt and schema version identifiers, persisted on every run.

These exist so a run stays explainable after the code that produced it has
moved on. ``SCHEMA_VERSION`` selects the parser used to read a run's stored
JSON (see :mod:`app.ai.schema_registry`); ``PROMPT_VERSION`` records which
wording produced its text.

Bump ``PROMPT_VERSION`` whenever prompt text changes in a way that could alter
output. Bump ``SCHEMA_VERSION`` — and register a new contract alongside the old
one rather than replacing it — whenever a persisted JSON shape changes.
"""

from __future__ import annotations

PROMPT_VERSION = "2026.08-p1"
"""Identifier for the current prompt wording."""

SCHEMA_VERSION = "v1"
"""Identifier for the current persisted-JSON contract family."""

MAX_REVISION_PASSES = 1
"""Hard bound on automatic revision. The workflow contains no loop over passes."""

MAX_PROVIDER_CALLS = 3
"""One batched generation, one batched critique, at most one batched revision."""
