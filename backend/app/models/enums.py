"""Centrally defined enums shared by ORM models and Pydantic schemas.

Defining each enum once here — rather than once per layer — is what makes
"status must use one centrally defined enum" true in practice: the database
column, the API schema, and the query-parameter type all import from here.
"""

from __future__ import annotations

from enum import StrEnum


class CampaignStatus(StrEnum):
    """Lifecycle status of a fictional campaign brief."""

    DRAFT = "draft"
    READY = "ready"
    ARCHIVED = "archived"


class MessageChannel(StrEnum):
    """Communication channel a generated message is written for.

    Deliberately excludes email, SMS, and social: those imply outbound sending,
    which this project does not do and must not appear to do. Each value below
    carries a genuinely different length and register, so channel is a real
    variable rather than decoration.
    """

    COMMUNITY_UPDATE = "community_update"
    FLYER_BLURB = "flyer_blurb"
    FAQ_ANSWER = "faq_answer"


class MessageObjective(StrEnum):
    """What one generated message is trying to accomplish."""

    EXPLAIN_PROPOSAL = "explain_proposal"
    INVITE_FEEDBACK = "invite_feedback"
    ANSWER_COMMON_QUESTION = "answer_common_question"


class MessageRunStatus(StrEnum):
    """Terminal-or-running state of one Message Studio workflow execution.

    There is no ``pending``: a run is created already ``running`` inside the
    same transaction, so no row ever sits in a state nothing can act on.
    """

    RUNNING = "running"
    SUCCEEDED = "succeeded"
    PARTIAL = "partial"
    FAILED = "failed"


class VariantWorkflowStatus(StrEnum):
    """How far through the workflow one variant progressed.

    There is deliberately no per-variant ``failed`` value — a provider failure
    is stage-wide and is recorded once on the run, not smeared across every
    variant it happened to interrupt.
    """

    GENERATED = "generated"
    CRITIQUED = "critiqued"
    REVISED = "revised"


class VariantReviewStatus(StrEnum):
    """Human review decision on one variant."""

    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class CampaignProtection(StrEnum):
    """How a campaign and everything beneath it may be changed.

    Set on the campaign — the root of the aggregate — so the whole graph
    inherits one answer instead of every child table carrying its own flag.

    ``NONE`` is the default and the only value existing rows can have: an
    ordinary record, fully mutable, never a cleanup candidate. The two other
    values are *positive* markers written deliberately, which is what keeps
    "temporary" from meaning "anything not protected" — an ordinary local
    record is neither protected nor disposable.
    """

    NONE = "none"
    SHOWCASE = "showcase"
    """Seeded portfolio data. Readable by everyone, mutable by nobody."""

    VISITOR = "visitor"
    """Created by a public-demo visitor. Quota-limited and safe to clean up."""


class SurveyDatasetStatus(StrEnum):
    """Analysis lifecycle of one imported survey dataset.

    Import always produces ``pending``: responses are persisted and validated
    before any model runs, so a failed analysis never costs the upload.
    """

    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class SentimentLabel(StrEnum):
    """The three classes this project supports.

    Sentiment estimation only. Nothing here infers respondent intent, voting
    behaviour, demographics, or party affiliation, and no such class exists.
    """

    POSITIVE = "positive"
    NEUTRAL = "neutral"
    NEGATIVE = "negative"


class EntityType(StrEnum):
    """Kind of entity an :class:`~app.models.activity_event.ActivityEvent` describes."""

    CAMPAIGN = "campaign"
    AUDIENCE_SEGMENT = "audience_segment"
    MESSAGE_RUN = "message_run"
    MESSAGE_VARIANT = "message_variant"
    SURVEY_DATASET = "survey_dataset"
    SURVEY_RESPONSE = "survey_response"


class ActivityEventType(StrEnum):
    """Application-defined activity event types.

    Every value corresponds to one successful, validated mutation. Nothing
    else may create an :class:`~app.models.activity_event.ActivityEvent`.
    """

    CAMPAIGN_CREATED = "campaign.created"
    CAMPAIGN_UPDATED = "campaign.updated"
    CAMPAIGN_STATUS_CHANGED = "campaign.status_changed"
    CAMPAIGN_DELETED = "campaign.deleted"
    SEGMENT_CREATED = "audience_segment.created"
    SEGMENT_UPDATED = "audience_segment.updated"
    SEGMENT_DELETED = "audience_segment.deleted"
    # Phase 2. Deliberately coarse: a run emits two rows regardless of how many
    # variants or provider calls it involved, and per-provider-call events do
    # not exist. Message text never appears in a description.
    MESSAGE_RUN_CREATED = "message_run.created"
    MESSAGE_RUN_COMPLETED = "message_run.completed"
    MESSAGE_RUN_FAILED = "message_run.failed"
    MESSAGE_VARIANT_APPROVED = "message_variant.approved"
    MESSAGE_VARIANT_REJECTED = "message_variant.rejected"
    MESSAGE_VARIANT_EDITED = "message_variant.edited"
    # Phase 3. Descriptions carry dataset names and counts only — never any
    # survey-response text.
    SURVEY_DATASET_IMPORTED = "survey_dataset.imported"
    SURVEY_ANALYSIS_SUCCEEDED = "survey_dataset.analysis_succeeded"
    SURVEY_ANALYSIS_FAILED = "survey_dataset.analysis_failed"
    SURVEY_RESPONSE_CORRECTED = "survey_response.corrected"
    SURVEY_DATASET_DELETED = "survey_dataset.deleted"


PHASE_2_EVENT_TYPES: frozenset[ActivityEventType] = frozenset(
    {
        ActivityEventType.MESSAGE_RUN_CREATED,
        ActivityEventType.MESSAGE_RUN_COMPLETED,
        ActivityEventType.MESSAGE_RUN_FAILED,
        ActivityEventType.MESSAGE_VARIANT_APPROVED,
        ActivityEventType.MESSAGE_VARIANT_REJECTED,
        ActivityEventType.MESSAGE_VARIANT_EDITED,
    }
)
"""Values added by Phase 2, referenced by the enum-extension migration's downgrade."""

PHASE_2_ENTITY_TYPES: frozenset[EntityType] = frozenset(
    {EntityType.MESSAGE_RUN, EntityType.MESSAGE_VARIANT}
)
"""Entity-type values added by Phase 2, referenced by the same downgrade."""

PHASE_3_EVENT_TYPES: frozenset[ActivityEventType] = frozenset(
    {
        ActivityEventType.SURVEY_DATASET_IMPORTED,
        ActivityEventType.SURVEY_ANALYSIS_SUCCEEDED,
        ActivityEventType.SURVEY_ANALYSIS_FAILED,
        ActivityEventType.SURVEY_RESPONSE_CORRECTED,
    }
)
"""Values added by Phase 3, referenced by the survey migration's downgrade."""

PHASE_3D_EVENT_TYPES: frozenset[ActivityEventType] = frozenset(
    {ActivityEventType.SURVEY_DATASET_DELETED}
)
"""Values added by the dataset-deletion revision, referenced by its downgrade.

Deliberately separate from ``PHASE_3_EVENT_TYPES``: that set describes exactly
what migration 0006 added, and its downgrade recreates the enum without those
values. Folding a later addition into it would make an older migration's
downgrade silently change meaning.
"""

PHASE_3_ENTITY_TYPES: frozenset[EntityType] = frozenset(
    {EntityType.SURVEY_DATASET, EntityType.SURVEY_RESPONSE}
)
"""Entity-type values added by Phase 3, referenced by the same downgrade."""
