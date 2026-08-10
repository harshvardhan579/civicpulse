"""Deterministic fake sentiment analyzer.

Used by the test suite, Playwright, and the default local demo. It runs no
model, touches no network, and costs nothing.

**It is not BERT and never claims to be.** It is a small keyword-and-digest
rule: recognisable cue words decide the label so controlled fixtures classify
predictably, and anything without a cue falls back to a SHA-256 digest of the
text so the result is still stable across processes and machines. Python's
``hash()`` is salted per process and would make every test run different.

The point is reproducibility, not quality. Nothing about its output should be
read as evidence about the real model's behaviour.
"""

from __future__ import annotations

import hashlib

from app.models.enums import SentimentLabel
from app.survey.analyzer import SentimentPrediction

_POSITIVE_CUES = frozenset(
    {
        "great",
        "excellent",
        "love",
        "helpful",
        "appreciate",
        "supportive",
        "pleased",
        "good",
        "better",
        "safer",
        "welcome",
        "clear",
        "improvement",
        "thank",
        "thanks",
        "glad",
        "positive",
    }
)
_NEGATIVE_CUES = frozenset(
    {
        "bad",
        "worse",
        "worst",
        "confusing",
        "unsafe",
        "dangerous",
        "waste",
        "frustrated",
        "frustrating",
        "angry",
        "oppose",
        "against",
        "poor",
        "delay",
        "delayed",
        "ignored",
        "expensive",
        "terrible",
        "negative",
    }
)
_NEUTRAL_CUES = frozenset(
    {"unsure", "unclear", "maybe", "neutral", "depends", "question", "when", "how"}
)

_ORDER = (SentimentLabel.POSITIVE, SentimentLabel.NEUTRAL, SentimentLabel.NEGATIVE)


def _digest_choice(text: str) -> tuple[SentimentLabel, float]:
    """Stable pseudo-classification for text carrying no cue word."""
    digest = hashlib.sha256(text.strip().lower().encode("utf-8")).digest()
    label = _ORDER[digest[0] % 3]
    # 0.55–0.94, so a fake confidence is never a suspiciously round number and
    # never claims near-certainty.
    confidence = 0.55 + (digest[1] % 40) / 100.0
    return label, round(confidence, 4)


class FakeSentimentAnalyzer:
    """A deterministic stand-in implementing :class:`SentimentAnalyzer`."""

    provider_name = "fake"
    model_name = "deterministic-keyword-v1"

    def __init__(self, *, fail_on_load: bool = False, fail_on_classify: bool = False) -> None:
        """Failure switches are constructor-only test fixtures.

        They are deliberately unreachable from a request field or an
        environment variable — a deployment must have no way to ask for a
        failure.
        """
        if fail_on_load:
            from app.survey.analyzer import AnalyzerLoadError

            raise AnalyzerLoadError(AnalyzerLoadError.safe_message)
        self._fail_on_classify = fail_on_classify
        self.call_count = 0
        """Batches classified. Tests assert on batching behaviour."""

    def classify(self, texts: list[str]) -> list[SentimentPrediction]:
        self.call_count += 1
        if self._fail_on_classify:
            from app.survey.analyzer import AnalyzerInferenceError

            raise AnalyzerInferenceError(AnalyzerInferenceError.safe_message)

        predictions: list[SentimentPrediction] = []
        for text in texts:
            words = {word.strip(".,!?;:'\"()").lower() for word in text.split()}
            if words & _NEGATIVE_CUES:
                predictions.append(SentimentPrediction(SentimentLabel.NEGATIVE, 0.91))
            elif words & _POSITIVE_CUES:
                predictions.append(SentimentPrediction(SentimentLabel.POSITIVE, 0.93))
            elif words & _NEUTRAL_CUES:
                predictions.append(SentimentPrediction(SentimentLabel.NEUTRAL, 0.78))
            else:
                label, confidence = _digest_choice(text)
                predictions.append(SentimentPrediction(label, confidence))
        return predictions
