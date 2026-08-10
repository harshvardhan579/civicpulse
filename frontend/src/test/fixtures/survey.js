/** Survey Intelligence fixtures, shaped exactly like the real API payloads. */

export const SURVEY_CONFIG_FAKE = {
  provider: 'fake',
  model: '',
  configured: true,
  is_deterministic_demo: true,
  is_local_model: false,
  analysis_version: 'v1',
  max_file_bytes: 1048576,
  max_responses: 200,
  max_response_chars: 2000,
  sentiment_labels: ['positive', 'neutral', 'negative'],
}

export const SURVEY_CONFIG_HUGGINGFACE = {
  ...SURVEY_CONFIG_FAKE,
  provider: 'huggingface',
  model: 'cardiffnlp/twitter-roberta-base-sentiment-latest',
  is_deterministic_demo: false,
  is_local_model: true,
}

export const SURVEY_CONFIG_DISABLED = {
  ...SURVEY_CONFIG_FAKE,
  provider: 'disabled',
  model: '',
  configured: false,
  is_deterministic_demo: false,
  is_local_model: false,
}

export const CAMPAIGN_LIST = {
  items: [
    {
      id: 'c1',
      title: 'Fictional Safe Routes to School Initiative',
      issue_area: 'Public infrastructure',
      jurisdiction: 'Cedar Hollow (fictional)',
      status: 'ready',
      is_synthetic: true,
    },
    {
      id: 'c2',
      title: 'Fictional Community Cooling Access Initiative',
      issue_area: 'Public health',
      jurisdiction: 'Port Alder (fictional)',
      status: 'draft',
      is_synthetic: true,
    },
  ],
  total: 2,
  limit: 100,
  offset: 0,
}

export const PENDING_DATASET = {
  id: 'd-pending',
  campaign_id: 'c1',
  name: 'Spring pulse check',
  source_filename: 'responses.csv',
  status: 'pending',
  response_count: 4,
  analyzer_provider: null,
  analyzer_model: null,
  analysis_version: null,
  error_code: null,
  error_message: null,
  started_at: null,
  finished_at: null,
  created_at: '2026-08-09T10:00:00Z',
  updated_at: '2026-08-09T10:00:00Z',
}

export const RUNNING_DATASET = {
  ...PENDING_DATASET,
  id: 'd-running',
  name: 'In-flight dataset',
  status: 'running',
  started_at: '2026-08-09T10:01:00Z',
}

export const FAILED_DATASET = {
  ...PENDING_DATASET,
  id: 'd-failed',
  name: 'Broken dataset',
  status: 'failed',
  error_code: 'analyzer_load_failed',
  error_message: 'The sentiment model could not be loaded.',
  finished_at: '2026-08-09T10:02:00Z',
}

export const SUCCEEDED_DATASET_SUMMARY = {
  ...PENDING_DATASET,
  id: 'd-done',
  name: 'Completed pulse check',
  status: 'succeeded',
  analyzer_provider: 'fake',
  analyzer_model: 'civicpulse-deterministic-v1',
  analysis_version: 'v1',
  started_at: '2026-08-09T10:03:00Z',
  finished_at: '2026-08-09T10:03:02Z',
}

/** A dataset analysed by the real local transformer, kept as history. */
export const HUGGINGFACE_DATASET_SUMMARY = {
  ...SUCCEEDED_DATASET_SUMMARY,
  id: 'd-hf',
  name: 'Local transformer pulse check',
  analyzer_provider: 'huggingface',
  analyzer_model: 'cardiffnlp/twitter-roberta-base-sentiment-latest',
}

export function datasetList(items) {
  return { items, total: items.length, limit: 50, offset: 0 }
}

function response(overrides) {
  return {
    id: 'r1',
    dataset_id: 'd-done',
    source_row: 1,
    response_text: 'The crossings feel safer for my kids.',
    segment_label: 'Parents',
    model_sentiment: 'positive',
    model_confidence: 0.9412,
    human_sentiment: null,
    corrected_at: null,
    effective_sentiment: 'positive',
    created_at: '2026-08-09T10:00:00Z',
    updated_at: '2026-08-09T10:03:02Z',
    ...overrides,
  }
}

export const RESPONSES = [
  response({ id: 'r1', source_row: 1 }),
  response({
    id: 'r2',
    source_row: 2,
    response_text: 'The meeting is scheduled for Tuesday.',
    segment_label: null,
    model_sentiment: 'neutral',
    model_confidence: 0.8801,
    effective_sentiment: 'neutral',
  }),
  response({
    id: 'r3',
    source_row: 3,
    response_text: 'The detours have been a nightmare.',
    segment_label: 'Commuters',
    model_sentiment: 'negative',
    model_confidence: 0.9134,
    effective_sentiment: 'negative',
  }),
  response({
    id: 'r4',
    source_row: 4,
    response_text: 'Still unclear when the work starts.',
    segment_label: 'Neighbours',
    model_sentiment: 'neutral',
    model_confidence: 0.7702,
    effective_sentiment: 'neutral',
  }),
]

function breakdown({ positive, neutral, negative, unlabelled = 0 }) {
  const labelled = positive + neutral + negative
  const pct = (value) => (labelled === 0 ? 0 : Math.round((value / labelled) * 1000) / 10)
  return {
    positive,
    neutral,
    negative,
    unlabelled,
    positive_pct: pct(positive),
    neutral_pct: pct(neutral),
    negative_pct: pct(negative),
  }
}

export const SUCCEEDED_DATASET_DETAIL = {
  ...SUCCEEDED_DATASET_SUMMARY,
  model_distribution: breakdown({ positive: 1, neutral: 2, negative: 1 }),
  effective_distribution: breakdown({ positive: 1, neutral: 2, negative: 1 }),
  total_responses: 4,
  corrected_count: 0,
  average_model_confidence: 0.8762,
  responses: RESPONSES,
}

/** The same dataset after row 2 was corrected from neutral to negative. */
export const CORRECTED_DATASET_DETAIL = {
  ...SUCCEEDED_DATASET_DETAIL,
  model_distribution: breakdown({ positive: 1, neutral: 2, negative: 1 }),
  effective_distribution: breakdown({ positive: 1, neutral: 1, negative: 2 }),
  corrected_count: 1,
  responses: [
    RESPONSES[0],
    {
      ...RESPONSES[1],
      human_sentiment: 'negative',
      corrected_at: '2026-08-09T11:00:00Z',
      effective_sentiment: 'negative',
    },
    RESPONSES[2],
    RESPONSES[3],
  ],
}

export const PENDING_DATASET_DETAIL = {
  ...PENDING_DATASET,
  model_distribution: breakdown({ positive: 0, neutral: 0, negative: 0, unlabelled: 4 }),
  effective_distribution: breakdown({ positive: 0, neutral: 0, negative: 0, unlabelled: 4 }),
  total_responses: 4,
  corrected_count: 0,
  average_model_confidence: null,
  responses: RESPONSES.map((entry) => ({
    ...entry,
    dataset_id: 'd-pending',
    model_sentiment: null,
    model_confidence: null,
    effective_sentiment: null,
  })),
}

export const FAILED_DATASET_DETAIL = {
  ...FAILED_DATASET,
  ...PENDING_DATASET_DETAIL,
  id: 'd-failed',
  status: 'failed',
  error_code: 'analyzer_load_failed',
  error_message: 'The sentiment model could not be loaded.',
}

export const HUGGINGFACE_DATASET_DETAIL = {
  ...SUCCEEDED_DATASET_DETAIL,
  ...HUGGINGFACE_DATASET_SUMMARY,
  model_distribution: SUCCEEDED_DATASET_DETAIL.model_distribution,
  effective_distribution: SUCCEEDED_DATASET_DETAIL.effective_distribution,
  total_responses: 4,
  corrected_count: 0,
  average_model_confidence: 0.9424,
  responses: RESPONSES,
}

/** Every count zero — the boundary that must not divide by zero. */
export const EMPTY_BREAKDOWN = breakdown({ positive: 0, neutral: 0, negative: 0 })
