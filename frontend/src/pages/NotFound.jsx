import { Link } from 'react-router-dom'

export default function NotFound() {
  return (
    <section className="rounded-lg border border-line bg-surface p-6 shadow-sm sm:p-8">
      <h2 className="font-serif text-2xl font-normal tracking-tight text-ink">Page not found</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        That route does not exist. Try Overview, Campaigns, or Activity from the navigation.
      </p>
      <Link
        to="/"
        className="mt-5 inline-flex rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-accent transition-colors hover:border-line-strong"
      >
        Back to Overview
      </Link>
    </section>
  )
}
