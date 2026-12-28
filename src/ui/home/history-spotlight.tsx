import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { Course } from '@/ui/course';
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
      className="grid grid-cols-1 gap-11 pt-20 min-[900px]:grid-cols-[5fr_7fr] min-[900px]:gap-[72px] min-[900px]:pt-28"
    >
      <div className="min-[900px]:sticky min-[900px]:top-10 min-[900px]:self-start">
        <div className="mb-5">
          <Course
            surfaces={spotlight.surfaces}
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

      <ol className="relative list-none pl-[44px] before:absolute before:top-[19px] before:bottom-0 before:left-[6px] before:w-[1.6px] before:bg-ink after:absolute after:top-[19px] after:bottom-0 after:left-[15px] after:w-[1.6px] after:bg-ink">
        {spotlight.events.map((ev) => (
          <li key={ev.id} className="relative pb-12 last:pb-2">
            <span
              aria-hidden="true"
              className="absolute top-3 left-[-40px] z-10 h-[15px] w-[15px] rounded-full border-[3px] border-paper bg-ink"
            />
            <strong className="block text-[1.75rem] leading-[1.2] font-semibold tracking-[-0.02em] text-ink tabular-nums">
              {ev.year}
            </strong>
            <h3 className="my-1.5 text-[1.3rem] font-semibold text-ink">
              {ev.title}
            </h3>
            <p className="max-w-[54ch] text-muted">{ev.summary}</p>
            <div className="mt-1">
              <SourceLink href={ev.sourceUrl} className="!text-[max(16px,0.94rem)]" />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
