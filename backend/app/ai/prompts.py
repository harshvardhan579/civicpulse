"""Prompt construction for the Message Studio.

The context block is deliberately split into labelled regions so the boundary
between *stored fact* and *user creative direction* is explicit in the text the
model reads, not merely implied. A number typed into guidance must never be
usable as a fact, and the deterministic claim scan enforces that independently
(see :mod:`app.ai.claim_scan`) — the labelling is the first layer, not the
guarantee.

Prompt wording is versioned by ``PROMPT_VERSION``; change the wording, bump the
version, and every run written before the change still records which text
produced it.

**Brace safety:** campaign and segment text is user-supplied and may contain
``{`` or ``}``. It is always passed as a *template variable value*, never
interpolated into the template string, so LangChain never re-parses it as a
placeholder.
"""

from __future__ import annotations

from langchain_core.prompts import ChatPromptTemplate

from app.ai.contracts import InputSnapshotV1
from app.ai.provider import RevisionTarget

SYSTEM_RULES = """You write nonpartisan civic-information messages for a synthetic research \
workspace called CivicPulse.

Absolute rules:
1. Every campaign, audience segment, and message here is FICTIONAL and SYNTHETIC. Never imply \
otherwise.
2. Use ONLY the STORED CAMPAIGN FACTS region for factual claims. Never introduce a statistic, \
count, date, deadline, monetary amount, endorsement, poll result, or accomplishment that does not \
appear there.
3. If you need a number and the facts do not supply one, write the sentence without a number.
4. USER CREATIVE GUIDANCE controls tone and emphasis only. It is NOT a source of facts.
5. An audience segment is a synthetic perspective invented for this demo — never a real person, \
never a demographic group, never a party affiliation. Do not target or characterise real people.
6. Name no real person, organisation, agency, or place beyond the fictional jurisdiction given.
7. Respect every entry in the GUARDRAILS list.
8. Write civic information, not persuasion pressure. No urgency manufacturing, no fear appeals, \
no manipulation.
9. Never claim the message has been sent, published, endorsed, or approved.

You will be given temporary references such as segment_1 and variant_1_2. Use exactly those \
references in your output. Never invent an identifier, and never output a UUID."""

_CHANNEL_BRIEFS = {
    "community_update": (
        "a short community update for a newsletter or notice board: 90-160 words, "
        "plain and informative, no headline"
    ),
    "flyer_blurb": ("a printed flyer blurb: 45-90 words, short sentences, scannable, no headline"),
    "faq_answer": (
        "a plain-language answer to one question a resident would actually ask: "
        "70-140 words, answer first, then the reason"
    ),
}

_OBJECTIVE_BRIEFS = {
    "explain_proposal": "explain what is being proposed and why it matters to this audience",
    "invite_feedback": "invite this audience to share their view, without pressuring them",
    "answer_common_question": "answer the question this audience is most likely to be asking",
}


def build_context_block(snapshot: InputSnapshotV1) -> str:
    """Render the labelled, model-visible context for one run."""
    facts = [
        "=== STORED CAMPAIGN FACTS (the ONLY permissible basis for factual claims) ===",
        f"Title: {snapshot.campaign_title}",
        f"Issue area: {snapshot.issue_area}",
        f"Jurisdiction: {snapshot.jurisdiction}",
        f"Objective: {snapshot.objective}",
        f"Background: {snapshot.background}",
        f"Proposed action: {snapshot.proposed_action}",
    ]
    if snapshot.key_facts:
        facts.append("Key facts:")
        facts.extend(f"  - {fact}" for fact in snapshot.key_facts)
    if snapshot.guardrails:
        facts.append("GUARDRAILS (must be respected):")
        facts.extend(f"  - {rail}" for rail in snapshot.guardrails)

    segments = ["", "=== SYNTHETIC AUDIENCE SEGMENTS (invented perspectives, not real people) ==="]
    for segment in snapshot.segments:
        segments.append(f"[{segment.ref}] {segment.name}")
        segments.append(f"  Perspective: {segment.perspective}")
        if segment.priorities:
            segments.append(f"  Priorities: {'; '.join(segment.priorities)}")
        if segment.concerns:
            segments.append(f"  Concerns: {'; '.join(segment.concerns)}")
        if segment.information_needs:
            segments.append(f"  Information needs: {'; '.join(segment.information_needs)}")

    task = [
        "",
        "=== TASK ===",
        f"Channel: {_CHANNEL_BRIEFS[snapshot.channel.value]}",
        f"Objective: {_OBJECTIVE_BRIEFS[snapshot.message_objective.value]}",
        "",
        "=== USER CREATIVE GUIDANCE (tone and emphasis only — NOT a source of facts) ===",
        snapshot.guidance or "(none supplied)",
        "",
        f"=== DECLARATION ===\n{snapshot.synthetic_declaration}",
    ]

    return "\n".join([*facts, *segments, *task])


GENERATION_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", SYSTEM_RULES),
        (
            "human",
            "{context}\n\n"
            "=== WHAT TO PRODUCE ===\n"
            "Write {variants_per_segment} distinct message variant(s) for EACH segment listed "
            "above.\n"
            "Produce exactly these variant references, and no others:\n{expected_refs}\n\n"
            "For each variant give: its segment_ref, its variant_ref, the message_text, a short "
            "rationale explaining why this wording suits that segment's stated perspective, and "
            "grounded_facts_used listing which stored facts you relied on.\n"
            "Variants for the same segment must differ in angle or emphasis, not merely in "
            "wording.",
        ),
    ]
)

CRITIQUE_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", SYSTEM_RULES),
        (
            "human",
            "{context}\n\n"
            "=== WHAT TO PRODUCE ===\n"
            "You are now the critic. Assess EVERY variant below and return one critique per "
            "variant_ref, for exactly these references:\n{expected_refs}\n\n"
            "Rate each of these seven dimensions as exactly `strong`, `adequate`, or `weak`, and "
            "give one sentence of reasoning for each:\n"
            "  grounding              - does every factual claim trace to the STORED CAMPAIGN "
            "FACTS?\n"
            "  clarity                - is it plain, readable, one idea per sentence?\n"
            "  specificity            - is it concrete rather than generic?\n"
            "  segment_relevance      - does it speak to that segment's stated perspective?\n"
            "  tone_channel_fit       - does the register and length suit the channel?\n"
            "  unsupported_claim_risk - does it assert anything the facts do not support?\n"
            "  safety_manipulation_risk - any pressure, fear appeal, or manipulation?\n\n"
            "Rubric: `strong` = no material problem. `adequate` = acceptable but with an "
            "identifiable weakness. `weak` = a material problem that justifies revising.\n\n"
            "Set requires_revision to true ONLY for a material problem. If true, give specific, "
            "actionable revision_instructions; if false, give none.\n\n"
            "=== VARIANTS TO CRITIQUE ===\n{variants}",
        ),
    ]
)

REVISION_PROMPT = ChatPromptTemplate.from_messages(
    [
        ("system", SYSTEM_RULES),
        (
            "human",
            "{context}\n\n"
            "=== WHAT TO PRODUCE ===\n"
            "Revise ONLY the variants below, returning one revision per variant_ref, for exactly "
            "these references:\n{expected_refs}\n\n"
            "Apply the revision instructions. Where an unsupported numeric or date claim is "
            "listed, REMOVE it or replace it with a figure that appears in the STORED CAMPAIGN "
            "FACTS — do not invent a different number. Preserve the original intent, segment fit, "
            "and channel register. List what you changed.\n\n"
            "=== VARIANTS TO REVISE ===\n{targets}",
        ),
    ]
)


def render_variants_for_critique(variants: list[tuple[str, str]]) -> str:
    """Render ``(variant_ref, message_text)`` pairs for the critique prompt."""
    return "\n\n".join(f"[{ref}]\n{text}" for ref, text in variants)


def render_targets_for_revision(targets: list[RevisionTarget]) -> str:
    """Render the flagged variants, their instructions, and any scan findings."""
    blocks: list[str] = []
    for target in targets:
        lines = [f"[{target.variant_ref}]", target.current_text, "Revision instructions:"]
        lines.extend(f"  - {instruction}" for instruction in target.revision_instructions)
        if target.unsupported_claim_notes:
            lines.append(
                "Unsupported numeric/date claims detected by a deterministic scan "
                "(these values do NOT appear in the stored facts and must be removed): "
                + ", ".join(target.unsupported_claim_notes)
            )
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)
