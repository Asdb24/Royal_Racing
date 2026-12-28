import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDateRange } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import type { BiggestRaceDayItem } from '@/lib/season-data';
import { GradeTag } from '@/ui/grade-tag';
import { ProperName } from '@/ui/proper-name';
import { isoDateInTimeZone } from './season-display';

export interface SeasonHighlightsProps {
  items: readonly BiggestRaceDayItem[];
  now?: Date;
}

export function SeasonHighlights({ items, now }: SeasonHighlightsProps) {
  const t = useTranslations('season');
  const locale = useLocale() as Locale;

  if (items.length === 0) return null;
  const todayIso = now ? isoDateInTimeZone(now, 'UTC') : null;

  return (
    <section aria-labelledby="biggest-race-days-heading" className="rr-highlights-strip mt-5 overflow-x-clip">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="biggest-race-days-heading"
          className="text-[1.1rem] font-semibold text-ink"
        >
          {t('highlightsHeading')}
        </h2>
        <p className="text-[0.9rem] text-muted">{t('demoPricesNote')}</p>
      </div>

      <div aria-hidden="true" className="rr-highlights-rail mt-2" />
      <ul className="rr-highlights-list relative flex w-full max-w-full list-none flex-nowrap overflow-x-auto border-b border-rule p-0 scroll-px-4">
        {items.map((item) => {
          const displayDate = item.headlineDate ?? item.onDate;
          const dateText = formatShortDateRange(displayDate, null, locale);
          const effectiveEndDate = item.endDate ?? item.onDate;
          const isPast = todayIso !== null && effectiveEndDate < todayIso;
          const priceText = !isPast && item.minPrice
            ? t('fromPrice', {
                price: formatMoney(item.minPrice.priceMinor, item.minPrice.currency, locale),
              })
            : null;
          const showJa = locale === 'ja';

          return (
            <li
              key={item.raceDaySlug}
              className="w-[248px] shrink-0 overflow-hidden border-r border-rule last:border-r-0 min-[1024px]:w-auto min-[1024px]:min-w-0 min-[1024px]:flex-1"
            >
              <Link
                href={`/race-days/${item.raceDaySlug}`}
                transitionTypes={['nav-forward']}
                className="rr-highlight-card flex h-full min-h-[116px] flex-col justify-between gap-2 px-3.5 py-3 text-ink no-underline hover:bg-mist"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <time
                      dateTime={displayDate}
                      className="whitespace-nowrap text-[0.9rem] font-medium text-muted tabular-nums"
                    >
                      {dateText}
                    </time>
                    <GradeTag
                      grade={item.headlineRace.grade}
                      localGrade={item.headlineRace.localGrade}
                      obstacle={item.headlineRace.obstacle}
                      className="shrink-0"
                    />
                  </div>
                  <p className="mt-1 text-base leading-snug font-semibold text-ink [&_[lang='ja']]:text-[0.9rem]">
                    <ProperName
                      nameEn={item.headlineRace.nameEn}
                      nameJa={showJa ? item.headlineRace.nameJa : null}
                      layout="stacked"
                    />
                  </p>
                </div>

                <div className="space-y-1 text-[0.9rem] tabular-nums">
                  <p className="min-w-0 text-muted [&_[lang='ja']]:text-[0.9rem]">
                    <ProperName
                      nameEn={item.venueNameEn}
                      nameJa={showJa ? item.venueNameJa : null}
                      layout="stacked"
                    />
                    <span className="mt-0.5 block">{t(`countries.${item.country}`)}</span>
                  </p>
                  {isPast ? (
                    <p className="font-semibold text-finish">{t('statuses.finished')}</p>
                  ) : priceText ? (
                    <p className="font-semibold text-ink">{priceText}</p>
                  ) : null}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
