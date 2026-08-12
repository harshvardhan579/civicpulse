/**
 * The CivicPulse identity, set in type rather than drawn.
 *
 * The previous mark was a rounded indigo square holding a waveform glyph —
 * the house style of every AI product launched in the last three years, and a
 * poor description of what this is. A civic research workspace is a
 * text-first instrument, so the name is simply set: the serif carries
 * "Civic", the same face at the interface weight carries "Pulse", and a
 * hairline rule separates the name from what it does.
 *
 * Built entirely from HTML and CSS. There is no image to load, nothing to
 * re-export at another size, and it stays legible when a font fails.
 */
export default function Wordmark() {
  return (
    <span className="min-w-0 flex-1">
      <span className="block font-serif text-[19px] leading-none tracking-tight text-ink">
        Civic<span className="text-accent">Pulse</span>
      </span>
      <span className="mt-1.5 flex items-center gap-2">
        <span className="h-px w-4 shrink-0 bg-line-strong" aria-hidden="true" />
        <span className="block truncate text-[10px] font-medium tracking-[0.09em] text-ink-muted uppercase">
          Message &amp; Survey Intelligence
        </span>
      </span>
    </span>
  )
}
