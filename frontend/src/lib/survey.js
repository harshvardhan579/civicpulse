/**
 * Presentation helpers for Survey Intelligence.
 *
 * Two rules run through all of it:
 *
 * 1. Nothing here computes a statistic. Counts, percentages, and averages all
 *    arrive from the API, which derives them from stored rows. These functions
 *    only choose words, icons, and tones.
 * 2. A dataset's own stored provenance is authoritative. The runtime analyzer
 *    setting describes what *would* run next, never what produced an existing
 *    result — switching the analyzer must not retitle history.
 */

import { CircleCheck, CircleSlash, CircleX, Loader, Minus, ThumbsDown, ThumbsUp } from 'lucide-react'

export const SENTIMENT_LABELS = ['positive', 'neutral', 'negative']

export const SENTIMENT_PRESENTATION = {
  positive: {
    label: 'Positive',
    icon: ThumbsUp,
    /* Text/border tone and the bar fill are separate: the fill sits behind
       nothing, so it can be the saturated colour, while text needs contrast. */
    textClassName: 'text-sentiment-positive',
    chipClassName: 'border-sentiment-positive/25 bg-sentiment-positive-soft text-sentiment-positive',
    barClassName: 'bg-sentiment-positive',
  },
  neutral: {
    label: 'Neutral',
    icon: Minus,
    textClassName: 'text-sentiment-neutral',
    chipClassName: 'border-sentiment-neutral/25 bg-sentiment-neutral-soft text-sentiment-neutral',
    barClassName: 'bg-sentiment-neutral',
  },
  negative: {
    label: 'Negative',
    icon: ThumbsDown,
    textClassName: 'text-sentiment-negative',
    chipClassName: 'border-sentiment-negative/25 bg-sentiment-negative-soft text-sentiment-negative',
    barClassName: 'bg-sentiment-negative',
  },
}

export const DATASET_STATUS_PRESENTATION = {
  pending: {
    label: 'Pending',
    icon: CircleSlash,
    tone: 'neutral',
    description: 'Imported and validated. Analysis has not been run.',
  },
  running: {
    label: 'Analyzing',
    icon: Loader,
    tone: 'accent',
    description: 'Classification is in progress.',
  },
  succeeded: {
    label: 'Complete',
    icon: CircleCheck,
    tone: 'positive',
    description: 'Every response carries a model sentiment.',
  },
  failed: {
    label: 'Failed',
    icon: CircleX,
    tone: 'caution',
    description: 'Analysis did not complete. No responses were labelled.',
  },
}

export function statusPresentation(status) {
  return (
    DATASET_STATUS_PRESENTATION[status] ?? {
      label: status ?? 'Unknown',
      icon: CircleSlash,
      tone: 'neutral',
      description: '',
    }
  )
}

export function sentimentPresentation(sentiment) {
  return SENTIMENT_PRESENTATION[sentiment] ?? null
}

/** Human-readable sentiment, or an explicit "not analysed" rather than a blank. */
export function sentimentLabel(sentiment) {
  return SENTIMENT_PRESENTATION[sentiment]?.label ?? 'Not analysed'
}

/**
 * Describe the analyzer that produced a *stored* result.
 *
 * Reads only the dataset's own columns. A dataset analysed by the local
 * transformer keeps saying so after the runtime is switched back to the
 * deterministic analyzer, because that is what actually happened.
 */
export function datasetProvenance(dataset) {
  if (!dataset?.analyzer_provider) return null

  if (dataset.analyzer_provider === 'huggingface') {
    return {
      title: 'Local transformer',
      /* RoBERTa is a BERT-family architecture. Naming the checkpoint matters
         more than the family name — it is the thing that can be looked up. */
      detail: `RoBERTa · ${dataset.analyzer_model}`,
      isLocalModel: true,
      isDeterministicDemo: false,
    }
  }
  if (dataset.analyzer_provider === 'fake') {
    return {
      title: 'Deterministic demo analyzer',
      detail: 'Keyword cues with a hashed fallback — not a trained model',
      isLocalModel: false,
      isDeterministicDemo: true,
    }
  }
  return {
    title: dataset.analyzer_provider,
    detail: dataset.analyzer_model ?? '',
    isLocalModel: false,
    isDeterministicDemo: false,
  }
}

/**
 * Describe the analyzer the *next* run would use, from `/survey/config`.
 * Deliberately separate from `datasetProvenance` so the two can never be
 * confused for one another at a call site.
 */
export function runtimeAnalyzer(config) {
  if (!config) return null
  if (!config.configured) {
    return {
      title: 'Analyzer not configured',
      detail: 'Sentiment analysis is switched off.',
      tone: 'caution',
    }
  }
  if (config.is_deterministic_demo) {
    return {
      title: 'Deterministic demo analyzer',
      detail: 'Runs locally with no model download and no network call.',
      tone: 'accent',
    }
  }
  if (config.is_local_model) {
    return {
      title: 'Local transformer',
      detail: `RoBERTa · ${config.model}`,
      tone: 'positive',
    }
  }
  return { title: config.provider, detail: config.model ?? '', tone: 'neutral' }
}

/** Format a 0–1 model confidence as a percentage string, or an em dash. */
export function formatConfidence(confidence) {
  if (confidence === null || confidence === undefined) return '—'
  return `${(Number(confidence) * 100).toFixed(1)}%`
}

/** Format a server-supplied percentage. Never computed here. */
export function formatPercent(pct) {
  if (pct === null || pct === undefined) return '0%'
  return `${Number(pct).toFixed(1)}%`
}

/** Bytes as a short human string, for the import dialog's stated limit. */
export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return ''
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} bytes`
}

/**
 * A sentence describing a distribution, for screen readers and for anyone who
 * cannot distinguish the bar segments. Built from the server's own numbers.
 */
export function describeDistribution(distribution, { total, kind = 'Model' } = {}) {
  if (!distribution) return ''
  const parts = SENTIMENT_LABELS.map(
    (label) =>
      `${SENTIMENT_PRESENTATION[label].label.toLowerCase()} ${distribution[label]} ` +
      `(${formatPercent(distribution[`${label}_pct`])})`,
  )
  const unlabelled = distribution.unlabelled
    ? `, and ${distribution.unlabelled} not analysed`
    : ''
  return `${kind} sentiment across ${total} response${total === 1 ? '' : 's'}: ${parts.join(', ')}${unlabelled}.`
}

/** True when a human correction has moved the effective result away from the model's. */
export function distributionsDiffer(model, effective) {
  if (!model || !effective) return false
  return SENTIMENT_LABELS.some((label) => model[label] !== effective[label])
}
