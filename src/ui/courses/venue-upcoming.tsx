import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { japaneseNameFor } from '@/lib/japanese-name';
import { formatMoney } from '@/lib/money';
import type { VenueDetail, VenueUpcomingRaceDay } from '@/modules/catalog';
import { GradeTag } from '@/ui/grade-tag';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';
import './catalog-filter-form.css';

export interface VenueUpcomingProps {
  venue: VenueDetail;
  locale: Locale;
}

const VISIBLE_UPCOMING_COUNT = 6;

function UpcomingRaceDayRow({
  day,
  country,
  locale,
}: {
  day: VenueUpcomingRaceDay;
  country: VenueDetail['country'];
  locale: Locale;
}) {
  const t = useTranslations('courses');
  const otherCount = Math.max(0, day.raceCount - 1);

  return (
    <li className="border-t border-rule">
      <Link
        href={`/race-days/${day.slug}`}
        transitionTypes={['nav-forward']}
        className="group grid min-h-[72px] grid-cols-1 items-center gap-x-6 gap-y-2 py-4 text-ink no-underline min-[768px]:grid-cols-[230px_minmax(0,1fr)_auto]"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <time dateTime={day.onDate} className="font-medium text-ink tabular-nums">
            {formatRaceDate(day.onDate, locale)}
          </time>
          {day.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
          {day.status === 'cancelled' ? (
            <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-dashed border-field bg-mist px-2.5 py-0.5 text-[0.9rem] font-medium text-ink">
              {t('raceDayCancelled')}
            </span>
          ) : null}
        </div>

        <div className="min-w-0">
          {day.headlineRace ? (
            <div className="flex flex-wrap items-center gap-2">
              <GradeTag
                grade={day.headlineRace.grade}
                localGrade={day.headlineRace.localGrade}
                obstacle={day.headlineRace.obstacle}
                pendingGrade={day.headlineRace.pendingGrade}
              />
              <span className="font-semibold text-ink group-hover:underline">
                <ProperName
                  nameEn={day.headlineRace.nameEn}
                  nameJa={japaneseNameFor(day.headlineRace.nameJa, country, locale)}
                  layout="inline"
                  locale={locale}
                />
              </span>
              {otherCount > 0 ? (
                <span className="text-[0.9rem] text-muted tabular-nums">
                  {t('andOtherRaces', { count: otherCount })}
                </span>
              ) : null}
            </div>
          ) : (
            <span className="text-[0.9rem] text-muted">{t('upcomingViewDay')}</span>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 min-[768px]:flex-col min-[768px]:items-end min-[768px]:gap-0.5">
          {day.minPriceMinor !== null && day.currency !== null ? (
            <span className="font-medium text-ink tabular-nums">
              {t('priceFrom', { price: formatMoney(day.minPriceMinor, day.currency, locale) })}
            </span>
          ) : null}
          <span className="text-[0.9rem] font-medium text-ink underline">
            {t('upcomingViewDay')}
          </span>
        </div>
      </Link>
    </li>
  );
}

export function VenueUpcoming({ venue, locale }: VenueUpcomingProps) {
  const t = useTranslations('courses');
  const visibleDays = venue.upcomingRaceDays.slice(0, VISIBLE_UPCOMING_COUNT);
  const extraDays = venue.upcomingRaceDays.slice(VISIBLE_UPCOMING_COUNT);

  return (
    <section aria-labelledby="venue-upcoming-heading" className="border-t border-rule py-8 min-[900px]:py-10">
      <h2 id="venue-upcoming-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('upcomingHeading')}
      </h2>

      {venue.status === 'closed' ? (
        <p className="rr-prose mt-4 text-muted">{t('upcomingClosedBody')}</p>
      ) : venue.upcomingRaceDays.length === 0 ? (
        <p className="rr-prose mt-4 text-muted">{t('upcomingEmptyBody')}</p>
      ) : (
        <>
          <Reveal as="ul" variant="rise" stagger className="mt-5 list-none border-b border-rule p-0">
            {visibleDays.map((day) => (
              <UpcomingRaceDayRow key={day.slug} day={day} country={venue.country} locale={locale} />
            ))}
          </Reveal>

          {extraDays.length > 0 ? (
            <details className="rr-upcoming-details mt-4">
              <summary className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-field bg-surface px-4 text-base font-medium text-ink hover:bg-mist">
                {t('upcomingSeeAll', { count: venue.upcomingRaceDays.length })}
              </summary>
              <ul className="mt-3 list-none border-b border-rule p-0">
                {extraDays.map((day) => (
                  <UpcomingRaceDayRow key={day.slug} day={day} country={venue.country} locale={locale} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}
