import { FlaskConical } from 'lucide-react'
import { Outlet } from 'react-router-dom'

import { useBackendHealth } from '../lib/useBackendHealth'
import Sidebar from './Sidebar'

/**
 * Application shell: the navigation rail, the synthetic-demo notice, and the
 * routed page body. Backend health is owned here and handed to pages through
 * the router outlet context.
 *
 * There is no page header. The band that used to sit above every screen
 * carried a static "Synthetic demo workspace" label and the backend
 * indicator, and on a 360px viewport those two rows plus the notice pushed
 * real content 276px down — better than a third of the display spent before
 * the page began. The label said nothing a visitor could act on, and health
 * has moved to the navigation rail (and the mobile drawer), where telemetry
 * belongs.
 *
 * Each page still renders its own heading in the body, deliberately: the
 * campaign detail and edit routes carry a dynamic id segment, so a static
 * path-to-title map in the shell could not describe them.
 */
export default function AppShell() {
  const health = useBackendHealth()
  // Reported by `/health`, which every screen already polls — so the notice
  // needs no request of its own and cannot disagree with the backend about
  // which mode is running.
  const isPublicDemo = health.service?.public_demo_mode === true

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <Sidebar health={health} />

      <div className="flex min-w-0 flex-1 flex-col">
        {isPublicDemo ? (
          /*
            One compact research notice, not a promotional banner. Every fact
            here is one a visitor needs before they trust a number on screen —
            that the data is invented, that the AI output is deterministic
            rather than a model's, and that the showcase will not let them
            edit it — so all of it stays visible at every width rather than
            collapsing behind a control on small screens.
          */
          <div
            role="note"
            className="border-b border-line bg-accent-soft/50 px-5 py-2.5 sm:px-8"
          >
            {/*
              Wider than the prose measure on purpose. This is a band read
              once, not a column read through, and holding it to 84ch left it
              three lines deep with most of a 1440px viewport empty beside it
              — chrome above every page, spent on whitespace.
            */}
            <p className="flex max-w-(--measure-note) items-start gap-2 text-[11px] leading-[1.5] text-ink-soft sm:max-w-[124ch] sm:text-xs">
              <FlaskConical
                size={13}
                className="mt-px shrink-0 text-accent"
                aria-hidden="true"
              />
              <span>
                <strong className="font-semibold text-ink">Synthetic demo.</strong> All data is
                fictional, and every AI result you see is{' '}
                <strong className="font-semibold text-ink">deterministic demo output</strong> — no
                hosted model is called. The showcase campaign is read-only; create your own to try
                everything.
              </span>
            </p>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-[1180px] flex-1 px-5 py-7 sm:px-8 lg:py-9">
          <Outlet context={health} />
        </main>

        {/*
          Names every kind of content the workspace now stores. Message
          variants and survey responses shipped in Phases 2 and 3; a footer
          that still listed only briefs and segments was describing an older
          build than the one running.
        */}
        <footer className="border-t border-line px-5 py-4 text-xs leading-relaxed text-ink-muted sm:px-8">
          Campaign briefs, audience segments, generated message variants, and survey responses in
          CivicPulse are fictional and synthetic. CivicPulse contains no real voter data.
        </footer>
      </div>
    </div>
  )
}
