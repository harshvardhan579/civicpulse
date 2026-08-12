/**
 * The read-only brief a reviewer reads back before generating.
 *
 * Every value here is derived from the live form state — this is a projection,
 * never a second editable copy of the form, and it holds no state of its own.
 * It shows names, not identifiers: the model never sees a UUID and neither
 * does the person confirming the request.
 *
 * The two closing sentences are load-bearing rather than decorative. A person
 * about to press a button labelled "Generate" needs to know, at that moment,
 * that what comes back is fictional synthetic text and that nothing leaves the
 * machine — outbound sending of any kind is out of scope for this project, and
 * the interface should say so where the question actually arises.
 *
 * @param {{campaignTitle: string, segmentNames: string[], channelLabel: string,
 *   objectiveLabel: string, variantsPerSegment: number, totalVariants: number,
 *   guidance: string}} props
 */
export default function MessageBriefReview({
  campaignTitle,
  segmentNames,
  channelLabel,
  objectiveLabel,
  variantsPerSegment,
  totalVariants,
  guidance,
}) {
  const trimmedGuidance = guidance.trim()

  return (
    <section aria-labelledby="studio-review-heading" className="border-t border-line pt-6">
      <h2
        id="studio-review-heading"
        className="font-serif text-lg font-normal tracking-tight text-ink"
      >
        Review the brief
      </h2>
      <p className="mt-0.5 max-w-(--measure-prose) text-sm text-ink-soft">
        What this request will ask for, read back from the choices above. Nothing here is editable.
      </p>

      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <ReviewRow term="Campaign">{campaignTitle}</ReviewRow>

        <ReviewRow term="Audience segments">
          {segmentNames.length === 0 ? (
            <span className="text-ink-muted">None selected yet</span>
          ) : (
            <>
              {segmentNames.join(', ')}
              <span className="text-ink-muted">
                {' '}
                ({segmentNames.length} selected)
              </span>
            </>
          )}
        </ReviewRow>

        <ReviewRow term="Channel">{channelLabel}</ReviewRow>
        <ReviewRow term="Message objective">{objectiveLabel}</ReviewRow>

        {/*
          Phrased so the backend field and the resulting total are both plain.
          `variants_per_segment` is a real request field; the total is simply
          it multiplied by the selection, not a separate setting.
        */}
        <ReviewRow term="Variants">
          <span className="tabular">{variantsPerSegment}</span> per segment ·{' '}
          <span className="tabular">{totalVariants}</span> in total
        </ReviewRow>

        {trimmedGuidance ? (
          <ReviewRow term="Creative guidance">
            {/*
              `whitespace-pre-wrap` keeps the line breaks the author typed,
              which the backend preserves too. Rendered as ordinary text — no
              `dangerouslySetInnerHTML`, no `contenteditable`.
            */}
            <span className="whitespace-pre-wrap">{trimmedGuidance}</span>
          </ReviewRow>
        ) : null}
      </dl>

      <p className="mt-5 max-w-(--measure-prose) border-l-2 border-line-strong pl-3 text-sm leading-relaxed text-ink-soft">
        Generating produces <strong className="font-semibold text-ink">fictional synthetic
        drafts</strong> for you to review. Nothing is sent, published, or delivered to anyone, and
        a draft is not evidence that its claims are accurate.
      </p>
    </section>
  )
}

function ReviewRow({ term, children }) {
  return (
    <>
      <dt className="text-sm text-ink-muted sm:pt-px">{term}</dt>
      <dd className="-mt-2.5 text-sm break-words text-ink sm:mt-0">{children}</dd>
    </>
  )
}
