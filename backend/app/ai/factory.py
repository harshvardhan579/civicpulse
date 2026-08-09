"""Selects the active Message Studio provider from configuration.

Kept apart from both implementations so neither imports the other: a test that
exercises the fake never imports ``langchain_openai``, and the live adapter
never has to know a fake exists.

Selection is by environment variable, so tests set ``LLM_PROVIDER`` and then
exercise the real code path rather than patching a mock over it.
"""

from __future__ import annotations

from app.ai.fake_provider import FakeMessageProvider
from app.ai.provider import MessageProvider, ProviderNotConfiguredError
from app.core.config import LLMProvider, Settings, get_settings


def get_provider(settings: Settings | None = None) -> MessageProvider:
    """Return the configured provider.

    Raises:
        ProviderNotConfiguredError: when the provider is ``disabled``, or is
            ``openai`` without the key and model it requires. Raised before any
            row is written, so an unconfigured deployment never leaves a
            half-created run behind.
    """
    settings = settings or get_settings()

    if settings.llm_provider is LLMProvider.FAKE:
        return FakeMessageProvider()

    if settings.llm_provider is LLMProvider.OPENAI:
        # Imported here rather than at module scope so selecting `fake` never
        # pulls the OpenAI SDK into the process.
        from app.ai.langchain_provider import LangChainMessageProvider

        return LangChainMessageProvider(settings)

    raise ProviderNotConfiguredError(ProviderNotConfiguredError.safe_message)
