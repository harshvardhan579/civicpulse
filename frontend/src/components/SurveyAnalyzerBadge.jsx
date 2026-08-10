import { CircleSlash, Cpu, FlaskConical } from 'lucide-react'

import Chip from './Chip'
import { runtimeAnalyzer } from '../lib/survey'

/**
 * States which analyzer the *next* analysis would use.
 *
 * Distinct from a dataset's stored provenance on purpose: this describes the
 * current runtime, and it must never be rendered next to a historical result
 * in a way that implies it produced that result.
 *
 * Carries no credential, because the analyzer has none — it is either a local
 * model or a deterministic stand-in.
 *
 * @param {{config: object|null}} props config is a SurveyAnalyzerConfigResponse.
 */
export default function SurveyAnalyzerBadge({ config }) {
  const analyzer = runtimeAnalyzer(config)
  if (!analyzer) return null

  if (!config.configured) {
    return (
      <Chip tone="caution" icon={CircleSlash}>
        Analyzer not configured
      </Chip>
    )
  }

  if (config.is_deterministic_demo) {
    return (
      <Chip
        tone="accent"
        icon={FlaskConical}
        title="Keyword cues with a hashed fallback. No model runs and no text leaves this machine."
      >
        Deterministic demo analyzer
      </Chip>
    )
  }

  return (
    <Chip tone="positive" icon={Cpu} title={`Runs locally on CPU. Model: ${config.model}`}>
      Local model · {config.model}
    </Chip>
  )
}
