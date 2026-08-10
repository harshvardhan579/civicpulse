"""Selects the active survey analyzer from configuration.

Kept apart from both implementations so neither imports the other: a test
exercising the fake never imports `transformers` (and so never pays the torch
import cost), and the real adapter never has to know a fake exists.
"""

from __future__ import annotations

from app.core.config import Settings, SurveyAnalyzerProvider, get_settings
from app.survey.analyzer import AnalyzerNotConfiguredError, SentimentAnalyzer
from app.survey.fake_analyzer import FakeSentimentAnalyzer


def get_analyzer(settings: Settings | None = None) -> SentimentAnalyzer:
    """Return the configured analyzer.

    Raises:
        AnalyzerNotConfiguredError: when the analyzer is ``disabled``. Raised
            before any dataset transitions to ``running``, so a misconfigured
            deployment never leaves a dataset stranded mid-analysis.
    """
    settings = settings or get_settings()

    if settings.survey_analyzer_provider is SurveyAnalyzerProvider.FAKE:
        return FakeSentimentAnalyzer()

    if settings.survey_analyzer_provider is SurveyAnalyzerProvider.HUGGINGFACE:
        # Imported here so choosing `fake` or `disabled` never imports torch.
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        return HuggingFaceSentimentAnalyzer(settings)

    raise AnalyzerNotConfiguredError(AnalyzerNotConfiguredError.safe_message)
