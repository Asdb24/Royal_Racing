import { ViewTransition, type CSSProperties } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatStart } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import { formatMoney } from '@/lib/money';
import type { DayMinPrice } from '@/lib/season-data';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { VenueListItem } from '@/modules/catalog';
import type { RaceListItem } from '@/modules/race-days';
import { buttonClasses } from '@/ui/button';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { formatRegion } from '@/ui/courses/region-names';
import { DisciplineTag } from '@/ui/discipline-tag';
import { resolveGradeTagView } from '@/ui/grade-tag';
import { ProperName } from '@/ui/proper-name';
import { resolveRaceDaySaleState } from '@/ui/race-day/sale-state';
import { TentativeTag } from '@/ui/tentative-tag';
import type { GroupedRaceDay } from './group-races';
import { LocalGradeBadge } from './local-grade-badge';

function RaceRowEntry({
  race,
  day,
  isPrimary,
}: {
  race: RaceListItem;
  day: GroupedRaceDay;
  isPrimary: boolean;
}) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;
  const start = race.startsAt ? formatStart(race.startsAt, day.timezone, locale) : null;
  const tzAbbr = race.startsAt ? formatReadableTimeZoneAbbr(race.startsAt, day.timezone, locale) : null;
  const showGrade =
    resolveGradeTagView({
      grade: race.grade,
      localGrade: race.localGrade,
      obstacle: race.obstacle,
    }) !== null || race.pendingGrade !== null;

  const secondaryRaceJa = japaneseNameFor(race.nameJa, day.country, locale);

  return (
    <li className="flex flex-col gap-1 border-l-2 border-rule pl-3">
      <div className="flex flex-wrap items-center gap-2">
        {showGrade ? (
          <span className="shrink-0">
            <LocalGradeBadge
              grade={race.grade}
              localGrade={race.localGrade}
              obstacle={race.obstacle}
              pendingGrade={race.pendingGrade}
              namespace="season"
            />
          </span>
        ) : null}
        {race.discipline !== 'gallop' ? (
          <span className="shrink-0">
            <DisciplineTag discipline={race.discipline} />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 text-[1.08rem] leading-snug font-semibold text-ink [&_[lang='ja']]:text-[0.92rem]">
          {isPrimary ? (
            <Link href={`/race-days/${day.raceDaySlug}`} transitionTypes={['nav-forward']} className="text-ink no-underline hover:underline">
              <ProperName nameEn={race.nameEn} nameJa={secondaryRaceJa} layout="stacked" />
            </Link>
          ) : (
            <ProperName nameEn={race.nameEn} nameJa={secondaryRaceJa} layout="stacked" />
          )}
        </span>
        {!day.allTentative && race.dateStatus === 'tentative' ? (
          <span className="shrink-0">
            <TentativeTag kind="date" />
          </span>
        ) : null}
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[0.92rem] text-muted tabular-nums">
        <span>{t(`surfaces.${race.surface}`)}</span>
        <span>{formatDistance(race.distanceM, locale, { country: day.country })}</span>
        {start ? <span>{start.local} {tzAbbr}{start.viewer ? ` (${t('viewerTime', { time: formatViewerTimeWithZone(race.startsAt!, locale, start.viewer) })})` : ''}</span> : null}
      </p>
    </li>
  );
}

export function SeasonRaceDayRow({
  day,
  venueMeta,
  dayPrice,
  shouldTransitionCourse,
  waveSlot,
  immediate = false,
  now,
}: {
  day: GroupedRaceDay;
  venueMeta?: VenueListItem;
  dayPrice?: DayMinPrice;
  shouldTransitionCourse: boolean;
  waveSlot?: number;
  immediate?: boolean;
  now?: Date;
}) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;
  const surfaces = venueMeta?.surface ?? [day.races[0]?.surface === 'jump' ? 'turf' : day.races[0]?.surface ?? 'dirt'];
  const direction = venueMeta?.direction ?? 'left';
  const dateText = formatRaceDate(day.onDate, locale);
  const venueLabel = locale === 'ja' && day.venueNameJa ? day.venueNameJa : day.venueNameEn;
  const secondaryVenueJa = japaneseNameFor(day.venueNameJa, day.country, locale);
  const displayRegion = formatRegion(day.region, locale);
  const saleState = resolveRaceDaySaleState({
    status: day.status,
    venueStatus: venueMeta?.status ?? 'active',
    standCount: dayPrice ? 1 : 0,
    onDate: day.onDate,
    timezone: day.timezone,
  }, { now });
  const ctaText = day.races.length > 1 ? t('openRaceDayMulti', { count: day.races.length }) : t('openRaceDay');
  const statusLabel = saleState.listStatusBadge ? t(`statuses.${saleState.listStatusBadge}`) : null;
  const rowStyle = waveSlot !== undefined ? ({ '--rr-row-slot': waveSlot } as CSSProperties) : undefined;

  return (
    <li
      className="rr-season-row py-5"
      data-season-reveal={immediate ? undefined : 'rise'}
      style={rowStyle}
    >
      <ViewTransition
        name={`race-day-${day.raceDaySlug}`}
        default="rr-vt-row-move"
        enter="rr-vt-row-enter"
        exit="rr-vt-row-exit"
        update="rr-vt-row-move"
      >
        <div className="grid grid-cols-1 gap-4 min-[768px]:grid-cols-[100px_minmax(0,1fr)_196px] min-[768px]:items-start min-[768px]:gap-5">
          <div className="hidden pt-1 min-[768px]:block" style={{ contain: 'layout style paint' }}>
            <Course surfaces={surfaces} surfaceOrder={sourcedSurfaceOrder(day.venueSlug)} direction={direction} size="mini" decorative transitionSlug={shouldTransitionCourse ? day.venueSlug : undefined} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <time dateTime={day.onDate} className="whitespace-nowrap text-base font-semibold text-ink tabular-nums">{dateText}</time>
              {day.allTentative ? <TentativeTag kind="date" /> : null}
            </div>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[0.95rem] text-muted [&_[lang='ja']]:text-[0.9rem]">
              <ProperName nameEn={day.venueNameEn} nameJa={secondaryVenueJa} layout="inline" />
              <span lang={locale !== 'en' && displayRegion === day.region ? 'en' : undefined}>{displayRegion}</span>
            </p>
            <ul className="mt-3 list-none space-y-2.5 p-0">
              {day.races.map((race, idx) => (
                <RaceRowEntry key={`${race.season}-${race.slug}`} race={race} day={day} isPrimary={idx === 0} />
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3 min-[768px]:flex-col min-[768px]:items-end min-[768px]:border-t-0 min-[768px]:pt-0 min-[768px]:text-right">
            {statusLabel ? (
              <p className="inline-flex items-center rounded-[4px] border border-finish px-2.5 py-0.5 text-[0.92rem] font-semibold text-finish">{statusLabel}</p>
            ) : dayPrice ? (
              <p className="text-[1.1rem] font-semibold text-ink tabular-nums">{t('fromPrice', { price: formatMoney(dayPrice.priceMinor, dayPrice.currency, locale) })}</p>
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
