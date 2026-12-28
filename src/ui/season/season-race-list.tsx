import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatMonthHeading } from '@/lib/dates';
import type { DayMinPrice } from '@/lib/season-data';
import { buildSeasonHref, type SeasonQueryParams } from '@/lib/season-params';
import type { VenueListItem } from '@/modules/catalog';
import type { RaceListItem } from '@/modules/race-days';
import { EmptyState } from '@/ui/empty-state';
import { groupRacesByMonthAndDay } from './group-races';
import { SeasonRaceDayRow } from './season-race-day-row';

export interface SeasonRaceListProps {
  items: readonly RaceListItem[];
  venuesBySlug: Record<string, VenueListItem>;
  params: SeasonQueryParams;
  dayPricesBySlug?: Record<string, DayMinPrice>;
}

export function SeasonRaceList({
  items,
  venuesBySlug,
  params,
  dayPricesBySlug = {},
}: SeasonRaceListProps) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;

  if (items.length === 0) {
    const resetHref = buildSeasonHref(params, {
      country: undefined,
      region: undefined,
      month: undefined,
      grade: undefined,
      discipline: undefined,
      surface: undefined,
      q: undefined,
      page: 1,
    });
    return (
      <section aria-labelledby="season-list-heading" className="mt-4">
        <h2 id="season-list-heading" className="sr-only">
          {t('listHeading')}
        </h2>
        <EmptyState
          headingLevel={3}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={{
            href: resetHref,
            label: t('clearFilters'),
            variant: 'primary',
          }}
          secondaryAction={
            params.view === 'all'
              ? undefined
              : {
                  href: buildSeasonHref(params, { view: 'all', page: 1 }),
                  label: t('viewAllDates'),
                  variant: 'quiet',
                }
          }
        />
      </section>
    );
  }

  const months = groupRacesByMonthAndDay(items);
  const usedCourseSlugs = new Set<string>();

  return (
    <section aria-labelledby="season-list-heading" className="space-y-8">
      <h2 id="season-list-heading" className="sr-only">
        {t('listHeading')}
      </h2>
      {months.map((month) => (
        <div key={month.yearMonth}>
          <h3 className="border-b-2 border-ink pb-2 text-[clamp(1.35rem,2.2vw,1.8rem)] font-semibold text-ink">
            {formatMonthHeading(month.yearMonth, locale)}
          </h3>
          <ul className="list-none divide-y divide-rule border-b border-rule p-0">
            {month.days.map((day) => {
              const shouldTransitionCourse = !usedCourseSlugs.has(day.venueSlug);
              if (shouldTransitionCourse) usedCourseSlugs.add(day.venueSlug);
              return (
                <SeasonRaceDayRow
                  key={day.raceDaySlug}
                  day={day}
                  venueMeta={venuesBySlug[day.venueSlug]}
                  dayPrice={dayPricesBySlug[day.raceDaySlug]}
                  shouldTransitionCourse={shouldTransitionCourse}
                />
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
