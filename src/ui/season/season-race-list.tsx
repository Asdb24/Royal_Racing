import { ViewTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMonthHeading, formatRaceDate, formatStart, formatTimeZoneAbbr } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import type { SeasonQueryParams } from '@/lib/season-params';
import type { VenueListItem } from '@/modules/catalog';
import type { RaceListItem } from '@/modules/race-days';
import { Course } from '@/ui/course';
import { EmptyState } from '@/ui/empty-state';
import { GradeTag } from '@/ui/grade-tag';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';
import { groupRacesByMonthAndDay, type GroupedRaceDay } from './group-races';

export interface SeasonRaceListProps {
  items: readonly RaceListItem[];
  venuesBySlug: Record<string, VenueListItem>;
  params: SeasonQueryParams;
}

function SeasonRaceDayRow({
  day,
  venueMeta,
  shouldTransitionCourse,
}: {
  day: GroupedRaceDay;
  venueMeta?: VenueListItem;
  shouldTransitionCourse: boolean;
}) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;
  const surfaces = venueMeta?.surface ?? [
    day.races[0]?.surface === 'jump' ? 'turf' : day.races[0]?.surface ?? 'dirt',
  ];
  const direction = venueMeta?.direction ?? 'left';

  return (
    <li className="py-5">
      <ViewTransition name={`race-day-${day.raceDaySlug}`}>
        <Link
          href={`/race-days/${day.raceDaySlug}`}
          transitionTypes={['nav-forward']}
          className="group grid min-h-[44px] grid-cols-1 gap-4 text-ink no-underline min-[768px]:grid-cols-[200px_124px_minmax(0,1fr)] min-[768px]:items-start min-[768px]:gap-6"
        >
          <div className="min-w-0">
            <time dateTime={day.onDate} className="block text-base font-semibold text-ink tabular-nums">
              {formatRaceDate(day.onDate, locale)}
            </time>
            <p className="mt-1 text-sm text-muted">
              <ProperName nameEn={day.venueNameEn} nameJa={day.venueNameJa} layout="stacked" />
            </p>
            <p lang={locale !== 'en' ? 'en' : undefined} className="mt-0.5 text-sm text-muted">{day.region}</p>
            {day.allTentative ? (
              <span className="mt-2 inline-block">
                <TentativeTag kind="date" />
              </span>
            ) : null}
          </div>

          <div className="hidden min-[768px]:block">
            <Course
              surfaces={surfaces}
              direction={direction}
              size="mini"
              decorative
              transitionSlug={shouldTransitionCourse ? day.venueSlug : undefined}
            />
          </div>

          <div className="min-w-0">
            <ul className="list-none space-y-2.5 p-0">
              {day.races.map((race) => {
                const start = race.startsAt ? formatStart(race.startsAt, day.timezone, locale) : null;
                const tzAbbr = race.startsAt ? formatTimeZoneAbbr(race.startsAt, day.timezone, locale) : null;
                return (
                  <li
                    key={`${race.season}-${race.slug}`}
                    className="flex flex-col gap-1 border-l-2 border-rule pl-3"
                  >
                    <div className="flex items-start gap-2">
                      <span className="shrink-0 pt-0.5">
                        <GradeTag grade={race.grade} obstacle={race.obstacle} pendingGrade={race.pendingGrade} />
                      </span>
                      <span className="min-w-0 flex-1 text-[1.08rem] leading-snug font-semibold text-ink group-hover:underline">
                        <ProperName nameEn={race.nameEn} nameJa={race.nameJa} layout="stacked" />
                      </span>
                      {!day.allTentative && race.dateStatus === 'tentative' ? (
                        <span className="shrink-0 pt-0.5">
                          <TentativeTag kind="date" />
                        </span>
                      ) : null}
                    </div>
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted tabular-nums">
                      <span>{t(`surfaces.${race.surface}`)}</span>
                      <span>{formatDistance(race.distanceM, locale, { country: day.country })}</span>
                      {start ? (
                        <span>
                          {start.local} {tzAbbr}
                          {start.viewer ? ` (${start.viewer})` : ''}
                        </span>
                      ) : null}
                    </p>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2.5 pl-3 text-sm font-medium text-ink underline underline-offset-4">
              {day.races.length > 1 ? t('openRaceDayMulti', { count: day.races.length }) : t('openRaceDay')}
            </p>
          </div>
        </Link>
      </ViewTransition>
    </li>
  );
}

export function SeasonRaceList({
  items,
  venuesBySlug,
  params,
}: SeasonRaceListProps) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;

  if (items.length === 0) {
    return (
      <section aria-labelledby="season-list-heading" className="mt-10">
        <h2 id="season-list-heading" className="sr-only">
          {t('listHeading')}
        </h2>
        <EmptyState
          headingLevel={3}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={{
            href: params.view === 'all' ? '/season?view=all' : '/season',
            label: t('clearFilters'),
            variant: 'primary',
          }}
          secondaryAction={
            params.view === 'all' ? undefined : { href: '/season?view=all', label: t('viewFullSeason'), variant: 'quiet' }
          }
        />
      </section>
    );
  }

  const months = groupRacesByMonthAndDay(items);
  const usedCourseSlugs = new Set<string>();

  return (
    <section aria-labelledby="season-list-heading" className="mt-10 space-y-12">
      <h2 id="season-list-heading" className="sr-only">
        {t('listHeading')}
      </h2>
      {months.map((month) => (
        <div key={month.yearMonth}>
          <h3 className="border-b-2 border-ink pb-2 text-[clamp(1.5rem,2.4vw,2rem)] font-semibold text-ink">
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
