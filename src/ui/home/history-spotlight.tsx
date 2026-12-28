import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { Course } from '@/ui/course';
import { Reveal } from '@/ui/motion';
import { SourceLink } from '@/ui/source-link';
import type { HomeHistorySpotlightView } from './home-types';

export async function HistorySpotlight({
  spotlight,
}: {
  spotlight: HomeHistorySpotlightView;
}) {
  const t = await getTranslations('home');

  return (
    <section
      aria-labelledby="home-history-heading"
      className="grid grid-cols-1 gap-11 pt-20 min-[900px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] min-[900px]:gap-12 min-[1100px]:gap-[72px] min-[900px]:pt-28"
    >
      <div className="min-w-0 min-[900px]:sticky min-[900px]:top-10 min-[900px]:self-start print:static">
        <div className="mb-5">
          <Course
            surfaces={spotlight.surfaces}
            surfaceOrder={spotlight.surfaceOrder}
            direction={spotlight.direction}
            size="card"
            decorative
          />
        </div>
        <h2
          id="home-history-heading"
          className="text-[clamp(2rem,3.6vw,3rem)] font-semibold text-ink"
        >
          {t.rich('historyTitle', {
            venue: spotlight.displayVenueName,
            year: spotlight.sinceYear,
            venueSpan: (chunks) => <span lang={spotlight.venuePrimaryLang}>{chunks}</span>,
          })}
        </h2>
        <p className="rr-prose mt-4 mb-6 text-muted">{t('historyLead')}</p>
        <Link
          href={`/venues/${spotlight.venueSlug}`}
          transitionTypes={['nav-forward']}
          className={buttonClasses('quiet')}
        >
          {t('historyReadAll')}
        </Link>
      </div>

      <ol className="relative min-w-0 list-none pl-[44px]">
        <svg
          aria-hidden="true"
          viewBox="0 0 22 100"
          preserveAspectRatio="none"
          className="pointer-events-none absolute top-[19px] bottom-0 left-0 h-[calc(100%-19px)] w-[22px]"
        >
          <path
            d="M6.8 0 V100"
            fill="none"
            stroke="var(--color-ink)"
            strokeWidth="1.6"
            className="rr-history-rail-path"
          />
          <path
            d="M15.8 0 V100"
            fill="none"
            stroke="var(--color-ink)"
            strokeWidth="1.6"
            className="rr-history-rail-path"
          />
        </svg>
        {spotlight.events.map((ev) => (
          <li key={ev.id} className="relative pb-12 last:pb-2">
            <span
              aria-hidden="true"
              className="rr-history-dot absolute top-3 left-[-40px] z-10 h-[15px] w-[15px] rounded-full border-[3px] border-paper bg-ink"
            />
            <Reveal variant="rise">
              <strong className="block text-[1.75rem] leading-[1.2] font-semibold tracking-[-0.02em] text-ink tabular-nums">
                {ev.year}
              </strong>
              <h3 className="my-1.5 text-[1.3rem] font-semibold text-ink">
                {ev.title}
              </h3>
              <p className="max-w-[54ch] text-muted">{ev.summary}</p>
              <div className="mt-1">
                <SourceLink href={ev.sourceUrl} />
              </div>
            </Reveal>
          </li>
        ))}
      </ol>
    </section>
  );
}
