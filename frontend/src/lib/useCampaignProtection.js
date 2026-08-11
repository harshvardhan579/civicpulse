import { api } from './api'
import { isReadOnly } from './protection'
import { useApiResource } from './useApiResource'

/**
 * Whether a campaign — and therefore everything beneath it — is read-only.
 *
 * Exists because the Message Studio run trace and the survey dataset page know
 * only a `campaign_id`; without this each would have to fetch and interpret the
 * campaign itself, and the rule would end up written five times.
 *
 * Protection is always read from authoritative API data. Never from a title, a
 * hardcoded id, or anything the seed happens to be called — a showcase renamed
 * tomorrow must still be protected, and a visitor campaign that happens to
 * share a name must not be.
 *
 * Fails open: while loading, or if the campaign cannot be fetched, this reports
 * *not* read-only. The backend refuses every protected mutation with a 403
 * regardless, so the cost of guessing wrong here is a control that explains
 * itself late — not an authorization hole. Guessing the other way would
 * disable the whole interface whenever a request was slow.
 *
 * @param {string|null|undefined} campaignId
 * @returns {{readOnly: boolean, campaign: object|null}}
 */
export function useCampaignProtection(campaignId) {
  const { data } = useApiResource(
    campaignId ? `campaign-protection:${campaignId}` : 'campaign-protection:none',
    (signal) => (campaignId ? api.getCampaign(campaignId, { signal }) : Promise.resolve(null)),
  )

  return { readOnly: isReadOnly(data), campaign: data ?? null }
}
