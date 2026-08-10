"""Plain data builders for valid request payloads used across the test suite.

Not a pytest fixture — just functions, so a test can build a payload and
mutate one field to make it invalid without fighting fixture indirection.
"""

from __future__ import annotations

from typing import Any


def campaign_payload(**overrides: Any) -> dict:
    payload = {
        "title": "Fictional Riverbend Streetlight Initiative",
        "issue_area": "Public infrastructure",
        "jurisdiction": "Riverbend (fictional municipality)",
        "objective": "Improve pedestrian visibility on three fictional downtown corridors.",
        "background": (
            "Synthetic background text describing an invented streetlight "
            "coverage gap for demonstration purposes only."
        ),
        "proposed_action": (
            "Synthetic proposed action describing a phased streetlight "
            "upgrade plan for this fictional scenario."
        ),
        "key_facts": ["Synthetic fact one", "Synthetic fact two"],
        "guardrails": ["No real data represented"],
    }
    payload.update(overrides)
    return payload


def message_run_payload(segment_ids: list[str], **overrides: Any) -> dict:
    payload = {
        "segment_ids": segment_ids,
        "channel": "community_update",
        "objective": "explain_proposal",
        "variants_per_segment": 2,
        "guidance": "Keep the tone plain and practical.",
    }
    payload.update(overrides)
    return payload


def segment_payload(**overrides: Any) -> dict:
    payload = {
        "name": "Evening Commuters",
        "perspective": "Synthetic perspective of residents who travel after dark.",
        "priorities": ["Well-lit crossings"],
        "concerns": ["Dark stretches near transit stops"],
        "information_needs": ["Timeline for lighting upgrades"],
    }
    payload.update(overrides)
    return payload


def survey_csv(
    rows: list[tuple[str, str | None]] | None = None,
    *,
    header: str = "response,segment",
) -> bytes:
    """Build a small CSV body. Every row is obviously synthetic."""
    rows = rows or [
        ("The new crossings are great and feel much safer", "Riders"),
        ("I am frustrated by the delays on this project", "Parents"),
        ("Unclear when the work actually starts", "Neighbours"),
    ]
    lines = [header]
    for text, segment in rows:
        lines.append(f'"{text}","{segment}"' if segment is not None else f'"{text}"')
    return ("\n".join(lines) + "\n").encode("utf-8")
