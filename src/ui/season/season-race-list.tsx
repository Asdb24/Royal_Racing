import { ViewTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatMonthHeading, formatRaceDate, formatStart } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import { formatMoney } from '@/lib/money';
import { regionName } from '@/lib/region-name';
import type { DayMinPrice } from '@/lib/season-data';
import { buildSeasonHref, type SeasonQueryParams } from '@/lib/season-params';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';
import type { VenueListItem } from '@/modules/catalog';
import type { RaceListItem } from '@/modules/race-days';
import { buttonClasses } from '@/ui/button';
import { Course } from '@/ui/course';
import { EmptyState } from '@/ui/empty-state';
import { GradeTag } from '@/ui/grade-tag';
import { ProperName } from '@/ui/proper-name';
import { resolveRaceDaySaleState } from '@/ui/race-day';
import { TentativeTag } from '@/ui/tentative-tag';
import { groupRacesByMonthAndDay, type GroupedRaceDay } from './group-races';

export interface SeasonRaceListProps {
  items: readonly RaceListItem[];
  venuesBySlug: Record<string, VenueListItem>;
  params: SeasonQueryParams;
  dayPricesBySlug?: Record<string, DayMinPrice>;
}

function SeasonRaceDayRow({
  day,
  venueMeta,
  dayPrice,
  shouldTransitionCourse,
}: {
  day: GroupedRaceDay;
  venueMeta?: VenueListItem;
  dayPrice?: DayMinPrice;
  shouldTransitionCourse: boolean;
}) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;
  const surfaces = venueMeta?.surface ?? [
    day.races[0]?.surface === 'jump' ? 'turf' : day.races[0]?.surface ?? 'dirt',
  ];
  const direction = venueMeta?.direction ?? 'left';
  const dateText = formatRaceDate(day.onDate, locale);
  const venueLabel = locale === 'ja' && day.venueNameJa ? day.venueNameJa : day.venueNameEn;
  const displayRegion = regionName(day.region, locale);
  const saleState = resolveRaceDaySaleState({
    status: day.status,
    venueStatus: venueMeta?.status ?? 'active',
    standCount: dayPrice ? 1 : 0,
  });
  const ctaText =
    day.races.length > 1
      ? t('openRaceDayMulti', { count: day.races.length })
      : t('openRaceDay');
  const statusLabel = saleState.listStatusBadge
    ? t(`statuses.${saleState.listStatusBadge}`)
    : null;

  return (
    <li className="py-5">
      <ViewTransition name={`race-day-${day.raceDaySlug}`}>
        <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-[100px_minmax(0,1fr)_196px] min-[768px]:items-start min-[768px]:gap-5">
          <div className="hidden pt-1 min-[768px]:block">
            <Course
              surfaces={surfaces}
              direction={direction}
              size="mini"
              decorative
              transitionSlug={shouldTransitionCourse ? day.venueSlug : undefined}
            />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <time
                dateTime={day.onDate}
                className="whitespace-nowrap text-base font-semibold text-ink tabular-nums"
              >
                {dateText}
              </time>
              {day.allTentative ? <TentativeTag kind="date" /> : null}
            </div>
            <p className="mt-1 text-[0.95rem] text-muted [&_[lang='ja']]:text-[0.9rem]">
              <ProperName nameEn={day.venueNameEn} nameJa={day.venueNameJa} layout="inline" />
              <span className="ml-2">
                ·{' '}
                <span lang={locale !== 'en' && displayRegion === day.region ? 'en' : undefined}>
                  {displayRegion}
                </span>
              </span>
            </p>

            <ul className="mt-3 list-none space-y-2.5 p-0">
              {day.races.map((race, raceIdx) => {
                const start = race.startsAt ? formatStart(race.startsAt, day.timezone, locale) : null;
                const tzAbbr = race.startsAt
                  ? formatReadableTimeZoneAbbr(race.startsAt, day.timezone, locale)
                  : null;
                return (
                  <li
                    key={`${race.season}-${race.slug}`}
                    className="flex flex-col gap-1 border-l-2 border-rule pl-3"
                  >
                    <div className="flex flex-wrap items-start gap-2">
                      <span className="shrink-0 pt-0.5">
                        <GradeTag
                          grade={race.grade}
                          obstacle={race.obstacle}
                          pendingGrade={race.pendingGrade}
                        />
                      </span>
                      <span className="min-w-0 flex-1 text-[1.08rem] leading-snug font-semibold text-ink [&_[lang='ja']]:text-[0.92rem]">
                        {raceIdx === 0 ? (
                          <Link
                            href={`/race-days/${day.raceDaySlug}`}
                            transitionTypes={['nav-forward']}
                            className="text-ink no-underline hover:underline"
                          >
                            <ProperName nameEn={race.nameEn} nameJa={race.nameJa} layout="stacked" />
                          </Link>
                        ) : (
                          <ProperName nameEn={race.nameEn} nameJa={race.nameJa} layout="stacked" />
                        )}
                      </span>
                      {!day.allTentative && race.dateStatus === 'tentative' ? (
                        <span className="shrink-0 pt-0.5">
                          <TentativeTag kind="date" />
                        </span>
                      ) : null}
                    </div>
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[0.92rem] text-muted tabular-nums">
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
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3 min-[768px]:flex-col min-[768px]:items-end min-[768px]:border-t-0 min-[768px]:pt-0 min-[768px]:text-right">
            {statusLabel ? (
              <p className="inline-flex items-center rounded-[4px] border border-finish px-2.5 py-0.5 text-[0.92rem] font-semibold text-finish">
                {statusLabel}
              </p>
            ) : dayPrice ? (
              <p className="text-[1.1rem] font-semibold text-ink tabular-nums">
                {t('fromPrice', {
                  price: formatMoney(dayPrice.priceMinor, dayPrice.currency, locale),
                })}
              </p>
            ) : (
              <p className="text-[0.92rem] text-muted">{t('statuses.unavailable')}</p>
            )}

            <Link
              href={`/race-days/${day.raceDaySlug}`}
              transitionTypes={['nav-forward']}
              aria-label={t('openRaceDayAria', { action: ctaText, venue: venueLabel, date: dateText })}
              className={`${buttonClasses('quiet')} min-h-[44px] whitespace-nowrap px-3.5 text-[0.95rem]`}
            >
              {ctaText}
            </Link>
          </div>
        </div>
      </ViewTransition>
    </li>
  );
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
