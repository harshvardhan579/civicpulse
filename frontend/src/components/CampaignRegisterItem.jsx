import { Link } from 'react-router-dom'

import { formatDateTime, formatRelativeTime } from '../lib/format'
import StatusBadge from './StatusBadge'
import SyntheticBadge from './SyntheticBadge'

/**
 * One brief in the campaign register, shared by the Campaigns page and the
 * Overview's recent list so the two can never describe a campaign differently.
 *
 * **One DOM, adapted responsively.** The same `<li>` becomes an aligned row on
 * wide screens and a stacked summary on narrow ones, through grid template
 * changes only. Rendering a separate desktop table and mobile card list would
 * put every campaign in the document twice, which is worse for assistive
 * technology than either layout is on its own.
 *
 * **The title is the link, not the row.** Making the whole row a single anchor
 * is how the previous card worked, and it is why the status and synthetic
 * badges had to sit inside the link text. A row-sized anchor also swallows
 * text selection and gives a screen reader one enormous link name. Here the
 * heading carries the only interactive element, and the metadata beside it is
 * ordinary readable text.
 *
 * @param {{campaign: object}} props campaign is a `CampaignSummary` from the API.
 */
export default function CampaignRegisterItem({ campaign }) {
  const segments = `${campaign.segment_count} ${campaign.segment_count === 1 ? 'segment' : 'segments'}`

  return (
    <li className="group grid grid-cols-1 gap-x-6 gap-y-2 border-b border-line px-1 py-4 transition-colors duration-(--motion-control) last:border-b-0 hover:bg-surface-muted md:grid-cols-[minmax(0,1fr)_auto] md:items-baseline md:py-3.5">
      <div className="min-w-0">
        {/*
          `break-words`, never `truncate`. A brief is identified by its title;
          hiding half of it to keep a column tidy makes the register harder to
          scan, not easier.
        */}
        <h3 className="text-[15px] leading-snug font-semibold break-words text-ink">
          <Link
            to={`/campaigns/${campaign.id}`}
            className="underline decoration-line-strong decoration-1 underline-offset-[3px] transition-colors duration-(--motion-control) hover:text-accent hover:decoration-accent group-hover:text-accent"
          >
            {campaign.title}
          </Link>
        </h3>

        <p className="mt-1 text-sm break-words text-ink-soft">
          {campaign.issue_area}
          <span className="text-ink-muted"> · {campaign.jurisdiction}</span>
        </p>
      </div>

      {/*
        Status, provenance and figures. Ordered after the title in the DOM so
        the reading order is "what this is, then how it stands" at every width.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
        <StatusBadge status={campaign.status} />
        {campaign.is_synthetic ? <SyntheticBadge /> : null}
        <span className="tabular text-xs whitespace-nowrap text-ink-muted">{segments}</span>
        <time
          dateTime={campaign.updated_at}
          title={`Updated ${formatDateTime(campaign.updated_at)}`}
          className="text-xs whitespace-nowrap text-ink-muted"
        >
          {formatRelativeTime(campaign.updated_at)}
        </time>
      </div>
    </li>
  )
}
