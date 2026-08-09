"""Live provider: LangChain + OpenAI.

Thin by design. Each stage is one ``prompt | model.with_structured_output(...)``
chain — no agents, no tools, no memory, no retrievers. Nothing in this workflow
needs them, and adding them would be a claim the code could not back up.

**Structured-output method.** ``with_structured_output(..., include_raw=True)``
is used so the adapter receives the parsed object, any parsing error, and the
raw message's usage metadata as three separate things rather than an exception
that discards the usage figures.

The default (function-calling) method is used rather than OpenAI's strict
``json_schema`` mode, because the V1 contracts use ``pattern`` and
length-constrained strings, which strict mode does not support — enabling it
would silently drop those constraints from the wire schema and call the result
"strict". The real guarantee is unchanged either way: every payload is
validated by Pydantic here, and the reference set is validated again in the
workflow. See ``docs/AI_WORKFLOW.md``.

**Nothing upstream crosses this boundary.** Provider exceptions are caught and
re-raised as :mod:`app.ai.provider` errors carrying CivicPulse's own message
text. Upstream exception strings can contain a key, an authorization header, or
a raw request body, so they are never interpolated, never logged, and never
chained into a message a caller could read.
"""

from __future__ import annotations

import logging
import time
from typing import Any, TypeVar

from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI
from pydantic import BaseModel, ValidationError

from app.ai.contracts import (
    CritiqueBatchV1,
    GenerationBatchV1,
    RevisionBatchV1,
    StageUsageV1,
)
from app.ai.prompts import (
    CRITIQUE_PROMPT,
    GENERATION_PROMPT,
    REVISION_PROMPT,
    build_context_block,
    render_targets_for_revision,
    render_variants_for_critique,
)
from app.ai.provider import (
    CritiqueRequest,
    GenerationRequest,
    ProviderCall,
    ProviderCallError,
    ProviderNotConfiguredError,
    ProviderOutputError,
    ProviderTimeoutError,
    RevisionRequest,
    expected_variant_refs,
)
from app.core.config import Settings

logger = logging.getLogger(__name__)

ModelT = TypeVar("ModelT", bound=BaseModel)


def _classify_upstream(exc: BaseException) -> ProviderCallError | ProviderTimeoutError:
    """Map an upstream exception to a CivicPulse error **without reading its text**.

    Class-name inspection rather than ``isinstance`` against ``openai.*`` keeps
    this working across SDK versions, and rather than message matching because
    an upstream message is exactly the thing that must never be read, logged,
    or re-raised.
    """
    name = type(exc).__name__
    if "Timeout" in name:
        return ProviderTimeoutError(ProviderTimeoutError.safe_message)
    return ProviderCallError(ProviderCallError.safe_message)


def _usage_from_raw(raw: Any, latency_ms: int) -> StageUsageV1:
    """Normalise LangChain's usage metadata into the provider-agnostic contract.

    Every token field stays optional: a provider that reports nothing yields
    absent fields, never zeros, because a zero would read as a measurement.
    """
    usage: dict[str, Any] = {}
    metadata = getattr(raw, "usage_metadata", None) or {}
    if isinstance(metadata, dict):
        usage = metadata

    def figure(key: str) -> int | None:
        value = usage.get(key)
        return int(value) if isinstance(value, int | float) else None

    return StageUsageV1(
        input_tokens=figure("input_tokens"),
        output_tokens=figure("output_tokens"),
        total_tokens=figure("total_tokens"),
        latency_ms=latency_ms,
    )


class LangChainMessageProvider:
    """Live implementation of :class:`~app.ai.provider.MessageProvider`."""

    provider_name = "openai"

    def __init__(self, settings: Settings) -> None:
        api_key = settings.openai_api_key.strip()
        model = settings.llm_model.strip()
        if not api_key or not model:
            # Raised before any row is written, so an unconfigured deployment
            # cannot leave half-created runs behind.
            raise ProviderNotConfiguredError(ProviderNotConfiguredError.safe_message)

        self.model_name = model
        self._llm = ChatOpenAI(
            model=model,
            api_key=api_key,
            timeout=settings.llm_timeout_seconds,
            # max_retries=0, deliberately: the application-level retry endpoint
            # is the only retry mechanism in this MVP. With SDK retries enabled,
            # one "logical stage invocation" could become several billed HTTP
            # requests, and the run's provider_call_count would understate what
            # actually happened. Three stages therefore mean at most three
            # HTTP requests.
            max_retries=0,
        )

    def _invoke(
        self, prompt: ChatPromptTemplate, schema: type[ModelT], values: dict[str, Any]
    ) -> ProviderCall[ModelT]:
        """Run one stage and return its validated payload plus usage.

        Chain construction is inside the sanitized boundary, not before it.
        ``with_structured_output`` and the ``|`` composition can both raise —
        on an unsupported schema, an incompatible model, or an SDK change — and
        those exceptions carry upstream text exactly like an invocation
        failure. Building the chain outside the ``try`` left that one path able
        to escape unsanitized.
        """
        started = time.perf_counter()
        try:
            chain = prompt | self._llm.with_structured_output(schema, include_raw=True)
            result = chain.invoke(values)
        except Exception as exc:  # noqa: BLE001 - re-raised as a CivicPulse error below
            error = _classify_upstream(exc)
            # Class name only. The message, args, and traceback of `exc` are
            # never logged: any of them can carry a key or a request body.
            logger.warning(
                "Message Studio provider call failed (error_code=%s, upstream=%s)",
                error.error_code,
                type(exc).__name__,
            )
            raise error from None

        latency_ms = int((time.perf_counter() - started) * 1000)

        if not isinstance(result, dict):  # pragma: no cover - contract of include_raw
            raise ProviderOutputError(ProviderOutputError.safe_message)

        if result.get("parsing_error") is not None or result.get("parsed") is None:
            logger.warning(
                "Message Studio provider returned unparsable output (error_code=%s)",
                ProviderOutputError.error_code,
            )
            raise ProviderOutputError(ProviderOutputError.safe_message)

        parsed = result["parsed"]
        try:
            payload = schema.model_validate(parsed)
        except ValidationError as exc:
            # The contract is ours, so the validation detail is safe to count
            # but not to forward; only the error count is logged.
            logger.warning(
                "Message Studio provider output failed contract validation "
                "(error_code=%s, errors=%d)",
                ProviderOutputError.error_code,
                len(exc.errors()),
            )
            raise ProviderOutputError(ProviderOutputError.safe_message) from None

        return ProviderCall(payload=payload, usage=_usage_from_raw(result.get("raw"), latency_ms))

    # -- protocol ------------------------------------------------------------

    def generate_batch(self, request: GenerationRequest) -> ProviderCall[GenerationBatchV1]:
        refs = expected_variant_refs(len(request.snapshot.segments), request.variants_per_segment)
        return self._invoke(
            GENERATION_PROMPT,
            GenerationBatchV1,
            {
                "context": build_context_block(request.snapshot),
                "variants_per_segment": request.variants_per_segment,
                "expected_refs": "\n".join(f"  - {ref}" for ref in refs),
            },
        )

    def critique_batch(self, request: CritiqueRequest) -> ProviderCall[CritiqueBatchV1]:
        pairs = [
            (variant.variant_ref, variant.message_text) for variant in request.generation.variants
        ]
        return self._invoke(
            CRITIQUE_PROMPT,
            CritiqueBatchV1,
            {
                "context": build_context_block(request.snapshot),
                "expected_refs": "\n".join(f"  - {ref}" for ref, _ in pairs),
                "variants": render_variants_for_critique(pairs),
            },
        )

    def revise_batch(self, request: RevisionRequest) -> ProviderCall[RevisionBatchV1]:
        return self._invoke(
            REVISION_PROMPT,
            RevisionBatchV1,
            {
                "context": build_context_block(request.snapshot),
                "expected_refs": "\n".join(
                    f"  - {target.variant_ref}" for target in request.targets
                ),
                "targets": render_targets_for_revision(request.targets),
            },
        )
