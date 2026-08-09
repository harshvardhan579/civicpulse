import { CircleSlash, FlaskConical, Sparkles } from 'lucide-react'

import Chip from './Chip'

/**
 * States how the Message Studio is currently configured.
 *
 * Never renders a key, a key prefix, or a key length — `/config` does not
 * return any of those, and this component must not invent a hint at one.
 *
 * @param {{config: object|null}} props config is a MessageStudioConfigResponse.
 */
export default function ProviderBadge({ config }) {
  if (!config) return null

  if (config.is_deterministic_demo) {
    return (
      <Chip tone="accent" icon={FlaskConical} title="No network call and no paid model is used.">
        Deterministic AI demo
      </Chip>
    )
  }

  if (config.configured) {
    return (
      <Chip tone="positive" icon={Sparkles} title={`Model: ${config.model}`}>
        Live AI provider · {config.model}
      </Chip>
    )
  }

  return (
    <Chip tone="caution" icon={CircleSlash}>
      AI provider not configured
    </Chip>
  )
}
