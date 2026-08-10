"""Analyzer boundary for survey sentiment.

One Protocol, one batched operation, three implementations selected by
configuration. The error types here are the only ones the service layer sees:
adapters catch whatever their library raises and re-raise one of these carrying
a message CivicPulse authored, because upstream tokenizer and model exceptions
routinely quote the input that caused them — which for this feature is survey
text.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from app.models.enums import SentimentLabel

ANALYSIS_VERSION = "v1"
"""Bumped when normalisation or label mapping changes, so an old dataset's
stored result stays explainable."""


class AnalyzerError(Exception):
    """Base for every analyzer failure the rest of the application may see."""

    error_code = "analyzer_error"
    safe_message = "The sentiment analyzer could not complete this request."


class AnalyzerNotConfiguredError(AnalyzerError):
    """The selected analyzer is disabled or missing what it needs."""

    error_code = "analyzer_unconfigured"
    safe_message = (
        "The sentiment analyzer is not configured. Set SURVEY_ANALYZER_PROVIDER to "
        "'fake' for the deterministic demo analyzer, or 'huggingface' to run a local model."
    )


class AnalyzerLoadError(AnalyzerError):
    """The model could not be loaded — missing weights, no disk, no network."""

    error_code = "analyzer_load_failed"
    safe_message = (
        "The sentiment model could not be loaded. It is downloaded on first use and "
        "cached locally; check that the model id is correct and the cache is writable."
    )


class AnalyzerInferenceError(AnalyzerError):
    """The model loaded but classification failed."""

    error_code = "analyzer_inference_failed"
    safe_message = "The sentiment model failed while classifying this dataset."


class AnalyzerOutputError(AnalyzerError):
    """The model returned something that could not be normalised."""

    error_code = "analyzer_invalid_output"
    safe_message = "The sentiment model returned output that could not be interpreted."


@dataclass(frozen=True)
class SentimentPrediction:
    """One normalised classification.

    ``confidence`` is the model's own probability for the label it chose. It is
    **not** a correctness measure: a confidently wrong label is entirely
    possible, which is exactly why human correction exists.
    """

    label: SentimentLabel
    confidence: float

    def __post_init__(self) -> None:
        if not 0.0 <= self.confidence <= 1.0:
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)


class SentimentAnalyzer(Protocol):
    """What every analyzer implementation must provide."""

    provider_name: str
    model_name: str

    def classify(self, texts: list[str]) -> list[SentimentPrediction]:
        """Classify a batch, returning exactly one prediction per input, in order.

        Implementations must return ``len(texts)`` predictions. The service
        layer verifies this and refuses to persist a short or long result
        rather than silently mislabelling rows.
        """
        ...
