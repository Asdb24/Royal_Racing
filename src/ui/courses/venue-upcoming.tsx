import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import type { VenueDetail } from '@/modules/catalog';
import { TentativeTag } from '@/ui/tentative-tag';

export interface VenueUpcomingProps {
  venue: VenueDetail;
  locale: Locale;
}

export function VenueUpcoming({ venue, locale }: VenueUpcomingProps) {
  const t = useTranslations('courses');

  return (
    <section aria-labelledby="venue-upcoming-heading" className="border-t border-rule py-10">
      <h2 id="venue-upcoming-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('upcomingHeading')}
      </h2>

      {venue.status === 'closed' ? (
        <p className="rr-prose mt-4 text-muted">{t('upcomingClosedBody')}</p>
      ) : venue.upcomingRaceDays.length === 0 ? (
        <p className="rr-prose mt-4 text-muted">{t('upcomingEmptyBody')}</p>
      ) : (
        <ul className="mt-5 list-none border-b border-rule p-0">
          {venue.upcomingRaceDays.map((day) => (
            <li key={day.slug} className="border-t border-rule">
              <Link
                href={`/race-days/${day.slug}`}
                transitionTypes={['nav-forward']}
                className="flex min-h-[56px] flex-wrap items-center justify-between gap-3 py-3 text-ink no-underline hover:underline"
              >
                <span className="flex flex-wrap items-center gap-3">
                  <time dateTime={day.onDate} className="font-medium tabular-nums">
                    {formatRaceDate(day.onDate, locale)}
                  </time>
                  {day.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
                </span>
                <span className="text-sm font-medium text-ink underline">
                  {t('upcomingViewDay')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
