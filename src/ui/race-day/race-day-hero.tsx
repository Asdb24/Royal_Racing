import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { daysUntilRaceDay, formatRaceDate, formatStart } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { RaceDayDetail } from '@/modules/race-days';
import { buttonClasses } from '@/ui/button';
import { formatRegion } from '@/ui/courses/region-names';
import { DisciplineTag } from '@/ui/discipline-tag';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';
import { pickHeadlineRace } from './order-races';
import { lowestStandPrice, resolveRaceDaySaleState, type RaceDaySaleContext } from './sale-state';

export { pickHeadlineRace };

export interface RaceDayHeroProps {
  day: RaceDayDetail;
  now: Date;
  saleContext?: RaceDaySaleContext;
  /** Set while tickets go by ballot, when there are no seats to choose yet. */
  ballotCta?: 'enter' | 'view';
}

export function RaceDayHero({ day, now, saleContext, ballotCta }: RaceDayHeroProps) {
  const t = useTranslations('raceDay');
  const tBallot = useTranslations('ballot.raceDay');
  const locale = useLocale() as Locale;

  const daysAway = daysUntilRaceDay(day.onDate, day.venue.timezone, now);
  const start = formatStart(day.firstRaceAt, day.venue.timezone, locale);
  const tzAbbr = formatReadableTimeZoneAbbr(day.firstRaceAt, day.venue.timezone, locale);
  const lowest = lowestStandPrice(day.stands);
  const saleState = resolveRaceDaySaleState(day, saleContext);
  const headlineRace = pickHeadlineRace(day.races);
  const allTentative =
    day.races.length > 0 && day.races.every((r) => r.dateStatus === 'tentative');
  const formattedRegion = formatRegion(day.venue.region, locale);
  const secondaryVenueJa = japaneseNameFor(day.venue.nameJa, day.venue.country, locale);
  const secondaryHeadlineJa = headlineRace
    ? japaneseNameFor(headlineRace.nameJa, day.venue.country, locale)
    : null;

  let countdownText: string;
  if (daysAway === 0) countdownText = t('countdownToday');
  else if (daysAway === 1) countdownText = t('countdownTomorrow');
  else if (daysAway > 1) countdownText = t('countdownDays', { count: daysAway });
  else countdownText = t('countdownPast', { count: Math.abs(daysAway) });

  return (
    <header className="mt-2">
      <Link
        href="/season"
        transitionTypes={['nav-back']}
        className="inline-flex min-h-[44px] items-center gap-1.5 text-base text-ink underline underline-offset-4 hover:bg-mist"
      >
        <span aria-hidden="true">←</span>
        <span>{t('backToSeason')}</span>
      </Link>

      <div className="mt-2 flex flex-col gap-4 min-[768px]:flex-row min-[768px]:items-end min-[768px]:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {headlineRace && headlineRace.discipline !== 'gallop' ? (
              <DisciplineTag discipline={headlineRace.discipline} />
            ) : null}
            {day.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
            {allTentative ? (
              <span className="text-[0.92rem] font-medium text-muted">
                {t('allProvisionalNote')}
              </span>
            ) : null}
          </div>

          <h1
            tabIndex={-1}
            className="mt-1.5 text-balance text-[clamp(2rem,4vw,3.1rem)] font-semibold text-ink [&_[lang='ja']]:text-[0.95rem]"
          >
            {headlineRace ? (
              <ProperName nameEn={headlineRace.nameEn} nameJa={secondaryHeadlineJa} layout="stacked" />
            ) : (
              <ProperName nameEn={day.venue.nameEn} nameJa={secondaryVenueJa} layout="stacked" />
            )}
          </h1>

          {day.races.length > 1 ? (
            <p className="mt-1.5 text-base text-muted">
              {t('raceCountSummary', { count: day.races.length })}
            </p>
          ) : null}
        </div>

        {saleState.canBuyNow ? (
          <a
            href="#stands-heading"
            className={`${buttonClasses('primary')} shrink-0 whitespace-nowrap`}
          >
            {ballotCta ? tBallot(ballotCta === 'enter' ? 'formHeading' : 'heroView') : t('chooseSeatsCta')}
          </a>
        ) : null}
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-4 border-y border-rule py-3 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-4">
        <div>
          <dt className="text-[0.92rem] text-muted">{t('summaryWhere')}</dt>
          <dd className="mt-1 text-base font-semibold text-ink">
            <Link
              href={`/venues/${day.venue.slug}`}
              className="inline-flex min-h-[44px] items-center text-ink underline underline-offset-4 hover:bg-mist [&_[lang='ja']]:text-[0.92rem]"
            >
              <ProperName
                nameEn={day.venue.nameEn}
                nameJa={secondaryVenueJa}
                layout="stacked"
              />
            </Link>
            <span className="block text-[0.92rem] font-normal text-muted">
              <span lang={locale !== 'en' && formattedRegion === day.venue.region ? 'en' : undefined}>
                {formattedRegion}
              </span>
              {locale === 'ja' ? '、' : ', '}
              {t(`countries.${day.venue.country}`)}
            </span>
          </dd>
        </div>

        <div>
          <dt className="text-[0.92rem] text-muted">{t('summaryWhen')}</dt>
          <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
            <time dateTime={day.onDate} className="block whitespace-nowrap">
              {formatRaceDate(day.onDate, locale)}
            </time>
            <span className="mt-1 flex flex-wrap items-center gap-2 text-[0.92rem] font-normal text-ink">
              <span>{t('firstRace')}: {start.local} {tzAbbr}</span>
              {day.timeEstimated ? <TentativeTag kind="time" /> : null}
            </span>
            {start.viewer ? (
              <span className="mt-0.5 block text-[0.92rem] font-normal text-muted">
                {t('viewerTime')}: {formatViewerTimeWithZone(day.firstRaceAt, locale, start.viewer)}
              </span>
            ) : null}
          </dd>
        </div>

        <div>
          <dt className="text-[0.92rem] text-muted">{t('summaryCountdown')}</dt>
          <dd className="mt-1 text-[1.25rem] font-semibold text-ink tabular-nums">{countdownText}</dd>
        </div>

        <div>
          <dt className="text-[0.92rem] text-muted">{t('summaryFrom')}</dt>
          <dd className="mt-1 font-semibold text-ink tabular-nums">
            {saleState.showReferencePrices && lowest ? (
              <span className="text-[1.25rem]">
                {t('fromPrice', { price: formatMoney(lowest.priceMinor, lowest.currency, locale) })}
              </span>
            ) : (
              <span className="text-base text-muted">{t('notOnSaleShort')}</span>
            )}
          </dd>
        </div>
      </dl>
    </header>
  );
}
