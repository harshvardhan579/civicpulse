"""Local BERT-family sentiment analyzer.

Runs `cardiffnlp/twitter-roberta-base-sentiment-latest` by default — a RoBERTa
model, which is a BERT-family transformer — locally on CPU through
`transformers`. Survey text never leaves the machine.

**What this model is not.** It is a general-purpose three-class sentiment
classifier trained on short social-media text. It was *not* trained on civic
surveys, on this project's data, or for any CivicPulse-specific task, and its
confidence is the model's own probability, not a measure of correctness. Those
limitations belong in the documentation and the UI, not in a footnote.

**Lazy loading is deliberate.** The weights are ~500 MB and download on first
use. Loading at import or startup would make `/ready` depend on a model
download, so the model is loaded on the first `classify` call and cached on the
instance for the rest of the process.
"""

from __future__ import annotations

import logging
from typing import Any

from app.core.config import Settings
from app.models.enums import SentimentLabel
from app.survey.analyzer import (
    AnalyzerInferenceError,
    AnalyzerLoadError,
    AnalyzerOutputError,
    SentimentPrediction,
)

logger = logging.getLogger(__name__)

# The cardiff model emits LABEL_0/1/2 or negative/neutral/positive depending on
# version. Both are mapped, and anything unrecognised is a controlled failure
# rather than a guess.
_LABEL_MAP: dict[str, SentimentLabel] = {
    "label_0": SentimentLabel.NEGATIVE,
    "label_1": SentimentLabel.NEUTRAL,
    "label_2": SentimentLabel.POSITIVE,
    "negative": SentimentLabel.NEGATIVE,
    "neutral": SentimentLabel.NEUTRAL,
    "positive": SentimentLabel.POSITIVE,
}


def _build_pipeline(**kwargs: Any) -> Any:
    """Construct the transformers pipeline.

    A named seam, for two reasons: the ``transformers`` import stays inside a
    function (so selecting `fake` or `disabled` never pays the torch import
    cost), and tests get one stable thing to patch instead of reaching into
    ``transformers``' lazy module machinery, whose attribute resolution order
    is not something this project should depend on.
    """
    from transformers import pipeline

    return pipeline(**kwargs)


class HuggingFaceSentimentAnalyzer:
    """Local transformer implementing :class:`SentimentAnalyzer`."""

    provider_name = "huggingface"

    def __init__(self, settings: Settings) -> None:
        self.model_name = settings.survey_analyzer_model.strip()
        self._max_length = settings.survey_analyzer_max_length
        self._batch_size = settings.survey_analyzer_batch_size
        self._pipeline: Any | None = None

    def _load(self) -> Any:
        """Load the pipeline once, on first use.

        Never at import or startup: the weights download on first run, and
        readiness must not depend on that.
        """
        if self._pipeline is not None:
            return self._pipeline
        try:
            self._pipeline = _build_pipeline(
                task="text-classification",
                model=self.model_name,
                tokenizer=self.model_name,
                top_k=None,  # return all class scores so the max is explicit
                device=-1,  # CPU
            )
        except Exception as exc:  # noqa: BLE001 - re-raised as a CivicPulse error
            # Class name only. Loader exceptions routinely embed paths and, for
            # tokenizer errors, the offending input text.
            logger.error(
                "Survey analyzer failed to load (error_code=%s, upstream=%s, model=%s)",
                AnalyzerLoadError.error_code,
                type(exc).__name__,
                self.model_name,
            )
            raise AnalyzerLoadError(AnalyzerLoadError.safe_message) from None
        return self._pipeline

    @staticmethod
    def _normalise(scores: Any) -> SentimentPrediction:
        """Turn one input's class scores into a normalised prediction."""
        if not isinstance(scores, list) or not scores:
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)

        best: dict[str, Any] | None = None
        best_score = float("-inf")
        for entry in scores:
            if not isinstance(entry, dict) or "label" not in entry or "score" not in entry:
                raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
            # A non-numeric score is malformed output, not a Python bug. Left
            # uncoerced it would raise ValueError/TypeError, which is *not* an
            # AnalyzerError and would escape the service's failure handling.
            try:
                score = float(entry["score"])
            except (TypeError, ValueError):
                raise AnalyzerOutputError(AnalyzerOutputError.safe_message) from None
            if best is None or score > best_score:
                best, best_score = entry, score

        assert best is not None  # noqa: S101 - guarded by the emptiness check above
        label = _LABEL_MAP.get(str(best["label"]).strip().lower())
        if label is None:
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)

        confidence = best_score
        # Clamp float noise rather than fail: a score of 1.0000000002 is not a
        # contract violation, it is arithmetic.
        confidence = min(1.0, max(0.0, confidence))
        return SentimentPrediction(label=label, confidence=round(confidence, 6))

    def classify(self, texts: list[str]) -> list[SentimentPrediction]:
        if not texts:
            return []
        classifier = self._load()

        predictions: list[SentimentPrediction] = []
        for start in range(0, len(texts), self._batch_size):
            batch = texts[start : start + self._batch_size]
            try:
                raw = classifier(batch, truncation=True, max_length=self._max_length)
            except Exception as exc:  # noqa: BLE001 - re-raised as a CivicPulse error
                logger.error(
                    "Survey analyzer inference failed (error_code=%s, upstream=%s, batch=%d)",
                    AnalyzerInferenceError.error_code,
                    type(exc).__name__,
                    len(batch),
                )
                raise AnalyzerInferenceError(AnalyzerInferenceError.safe_message) from None

            if not isinstance(raw, list) or len(raw) != len(batch):
                raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
            predictions.extend(self._normalise(scores) for scores in raw)

        if len(predictions) != len(texts):  # pragma: no cover - defensive
            raise AnalyzerOutputError(AnalyzerOutputError.safe_message)
        return predictions
