"""Analyzer boundary tests.

The Hugging Face adapter is exercised with a stubbed `transformers.pipeline`.
Nothing in this file downloads a model or opens a network connection — the real
model is validated once, by hand, in a separate bounded smoke test recorded in
docs/SURVEY_INTELLIGENCE.md.
"""

from __future__ import annotations

import logging

import pytest

from app.core.config import Settings, SurveyAnalyzerProvider
from app.models.enums import SentimentLabel
from app.survey.analyzer import (
    ANALYSIS_VERSION,
    AnalyzerInferenceError,
    AnalyzerLoadError,
    AnalyzerNotConfiguredError,
    AnalyzerOutputError,
    SentimentPrediction,
)
from app.survey.factory import get_analyzer
from app.survey.fake_analyzer import FakeSentimentAnalyzer


def hf_settings(**overrides) -> Settings:
    return Settings(
        SURVEY_ANALYZER_PROVIDER="huggingface",
        SURVEY_ANALYZER_MODEL="cardiffnlp/twitter-roberta-base-sentiment-latest",
        **overrides,
    )


class TestFactory:
    def test_disabled_raises_before_anything_is_loaded(self) -> None:
        with pytest.raises(AnalyzerNotConfiguredError):
            get_analyzer(Settings(SURVEY_ANALYZER_PROVIDER="disabled"))

    def test_fake_is_selected_and_identifies_itself_honestly(self) -> None:
        analyzer = get_analyzer(Settings(SURVEY_ANALYZER_PROVIDER="fake"))
        assert analyzer.provider_name == "fake"
        # It must never claim to be BERT or a transformer.
        assert "bert" not in analyzer.model_name.lower()
        assert "roberta" not in analyzer.model_name.lower()
        assert "deterministic" in analyzer.model_name

    def test_the_provider_enum_has_no_hosted_option(self) -> None:
        assert {p.value for p in SurveyAnalyzerProvider} == {"disabled", "fake", "huggingface"}

    def test_analysis_version_is_recorded(self) -> None:
        assert ANALYSIS_VERSION == "v1"


class TestFakeAnalyzer:
    def test_cue_words_classify_predictably(self) -> None:
        analyzer = FakeSentimentAnalyzer()
        predictions = analyzer.classify(
            ["This is great and helpful", "I am frustrated and angry", "Unclear when it starts"]
        )
        assert [p.label for p in predictions] == [
            SentimentLabel.POSITIVE,
            SentimentLabel.NEGATIVE,
            SentimentLabel.NEUTRAL,
        ]

    def test_cue_free_text_is_stable_across_instances(self) -> None:
        """SHA-256, not hash(): a salted hash would differ per process."""
        text = ["an entirely uncued synthetic sentence"]
        first = FakeSentimentAnalyzer().classify(text)[0]
        second = FakeSentimentAnalyzer().classify(text)[0]
        assert (first.label, first.confidence) == (second.label, second.confidence)

    def test_confidence_is_always_in_range(self) -> None:
        predictions = FakeSentimentAnalyzer().classify(
            [f"synthetic sentence number {i}" for i in range(50)]
        )
        assert all(0.0 <= p.confidence <= 1.0 for p in predictions)

    def test_one_prediction_per_input(self) -> None:
        texts = [f"synthetic {i}" for i in range(7)]
        assert len(FakeSentimentAnalyzer().classify(texts)) == len(texts)

    def test_empty_input_returns_empty(self) -> None:
        assert FakeSentimentAnalyzer().classify([]) == []


class TestSentimentPredictionContract:
    @pytest.mark.parametrize("confidence", [-0.01, 1.01, 5.0])
    def test_out_of_range_confidence_is_rejected(self, confidence: float) -> None:
        with pytest.raises(AnalyzerOutputError):
            SentimentPrediction(SentimentLabel.POSITIVE, confidence)

    @pytest.mark.parametrize("confidence", [0.0, 0.5, 1.0])
    def test_boundary_confidence_is_accepted(self, confidence: float) -> None:
        assert SentimentPrediction(SentimentLabel.NEUTRAL, confidence).confidence == confidence


class StubPipeline:
    """Stands in for `transformers.pipeline`. No model, no network."""

    def __init__(self, scores_per_input, *, raise_on_call: Exception | None = None) -> None:
        self._scores = scores_per_input
        self._raise = raise_on_call
        self.calls: list[dict] = []

    def __call__(self, batch, **kwargs):
        self.calls.append({"size": len(batch), **kwargs})
        if self._raise is not None:
            raise self._raise
        return [self._scores for _ in batch]


def install_stub(monkeypatch: pytest.MonkeyPatch, stub) -> None:
    """Patch the adapter's own pipeline seam, so `transformers` is never used."""
    monkeypatch.setattr("app.survey.huggingface_analyzer._build_pipeline", lambda **kwargs: stub)


class TestHuggingFaceAdapter:
    POSITIVE_SCORES = [
        {"label": "negative", "score": 0.02},
        {"label": "neutral", "score": 0.10},
        {"label": "positive", "score": 0.88},
    ]

    def test_it_normalises_the_highest_scoring_class(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        install_stub(monkeypatch, StubPipeline(self.POSITIVE_SCORES))
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        predictions = analyzer.classify(["A synthetic response"])

        assert predictions[0].label is SentimentLabel.POSITIVE
        assert predictions[0].confidence == pytest.approx(0.88)

    def test_label_0_1_2_naming_is_mapped(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Some revisions of the model emit LABEL_0/1/2 instead of words."""
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        install_stub(
            monkeypatch,
            StubPipeline(
                [
                    {"label": "LABEL_0", "score": 0.7},
                    {"label": "LABEL_1", "score": 0.2},
                    {"label": "LABEL_2", "score": 0.1},
                ]
            ),
        )
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        assert analyzer.classify(["x"])[0].label is SentimentLabel.NEGATIVE

    def test_the_model_is_not_loaded_until_the_first_classify(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Loading at construction would put a ~500 MB download on the
        readiness path."""
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        loaded: list[bool] = []

        def _pipeline(**kwargs):
            loaded.append(True)
            return StubPipeline(self.POSITIVE_SCORES)

        monkeypatch.setattr("app.survey.huggingface_analyzer._build_pipeline", _pipeline)

        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        assert loaded == [], "constructing the analyzer must not load the model"
        analyzer.classify(["x"])
        assert loaded == [True]
        analyzer.classify(["y"])
        assert loaded == [True], "the pipeline is cached after the first load"

    def test_truncation_and_max_length_are_applied(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        stub = StubPipeline(self.POSITIVE_SCORES)
        install_stub(monkeypatch, stub)
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings(SURVEY_ANALYZER_MAX_LENGTH=128))
        analyzer.classify(["x"])

        assert stub.calls[0]["truncation"] is True
        assert stub.calls[0]["max_length"] == 128

    def test_inference_runs_in_bounded_batches(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        stub = StubPipeline(self.POSITIVE_SCORES)
        install_stub(monkeypatch, stub)
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings(SURVEY_ANALYZER_BATCH_SIZE=4))
        predictions = analyzer.classify([f"synthetic {i}" for i in range(10)])

        assert len(predictions) == 10
        assert [call["size"] for call in stub.calls] == [4, 4, 2]

    def test_a_load_failure_is_sanitized(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        leaked = "MODEL-PATH-AND-INPUT-TEXT-THAT-MUST-NOT-LEAK"

        def _explode(**kwargs):
            raise RuntimeError(leaked)

        monkeypatch.setattr("app.survey.huggingface_analyzer._build_pipeline", _explode)
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())

        with caplog.at_level(logging.DEBUG), pytest.raises(AnalyzerLoadError) as raised:
            analyzer.classify(["x"])

        assert leaked not in str(raised.value)
        assert leaked not in caplog.text
        # The log records the class name only.
        assert "RuntimeError" in caplog.text

    def test_an_inference_failure_is_sanitized(
        self, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        leaked = "TOKENIZER-ECHOED-THE-RESPONSE-TEXT"
        install_stub(
            monkeypatch, StubPipeline(self.POSITIVE_SCORES, raise_on_call=ValueError(leaked))
        )
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())

        with caplog.at_level(logging.DEBUG), pytest.raises(AnalyzerInferenceError) as raised:
            analyzer.classify(["a synthetic response"])

        assert leaked not in str(raised.value)
        assert leaked not in caplog.text
        assert "a synthetic response" not in caplog.text

    @pytest.mark.parametrize(
        "scores",
        [
            [],
            [{"label": "unknown_class", "score": 0.9}],
            [{"label": "positive"}],
            "not-a-list",
        ],
    )
    def test_uninterpretable_output_is_a_controlled_failure(
        self, monkeypatch: pytest.MonkeyPatch, scores
    ) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        install_stub(monkeypatch, StubPipeline(scores))
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        with pytest.raises(AnalyzerOutputError):
            analyzer.classify(["x"])

    @pytest.mark.parametrize("score", ["high", None, {}, [0.9]])
    def test_a_non_numeric_score_is_an_analyzer_error_not_a_valueerror(
        self, monkeypatch: pytest.MonkeyPatch, score
    ) -> None:
        """Left uncoerced, `float("high")` raises ValueError — which is not an
        AnalyzerError, so it would escape the service's failure handling and
        strand the dataset in `running`."""
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        install_stub(monkeypatch, StubPipeline([{"label": "positive", "score": score}]))
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        with pytest.raises(AnalyzerOutputError):
            analyzer.classify(["x"])

    def test_the_highest_score_still_wins_when_scores_are_numeric_strings(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Coercion must not become string comparison: "0.9" > "0.11" is true
        lexically and numerically, but "0.9" > "0.11" reversed would not be."""
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        install_stub(
            monkeypatch,
            StubPipeline(
                [
                    {"label": "negative", "score": "0.11"},
                    {"label": "positive", "score": "0.9"},
                    {"label": "neutral", "score": "0.2"},
                ]
            ),
        )
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        prediction = analyzer.classify(["x"])[0]
        assert prediction.label is SentimentLabel.POSITIVE
        assert prediction.confidence == pytest.approx(0.9)

    def test_a_score_slightly_over_one_is_clamped_not_rejected(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Float noise is arithmetic, not a contract violation."""
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        install_stub(monkeypatch, StubPipeline([{"label": "positive", "score": 1.0000000002}]))
        analyzer = HuggingFaceSentimentAnalyzer(hf_settings())
        assert analyzer.classify(["x"])[0].confidence == 1.0

    def test_empty_input_never_loads_the_model(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from app.survey.huggingface_analyzer import HuggingFaceSentimentAnalyzer

        def _explode(**kwargs):  # pragma: no cover - must not be reached
            raise AssertionError("the model must not load for an empty batch")

        monkeypatch.setattr("app.survey.huggingface_analyzer._build_pipeline", _explode)
        assert HuggingFaceSentimentAnalyzer(hf_settings()).classify([]) == []
