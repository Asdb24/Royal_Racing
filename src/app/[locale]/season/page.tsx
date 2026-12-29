import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import { formatMonthHeading } from '@/lib/dates';
import { getCachedSeasonPageData, SEASON_PAGE_SIZE } from '@/lib/season-data';
import {
  parseSeasonSearchParams,
  seasonParamsToRecord,
} from '@/lib/season-params';
import { PageTransition } from '@/ui/page-transition';
import { Pagination } from '@/ui/pagination';
import {
  groupRacesByMonthAndDay,
  SeasonActiveSummary,
  SeasonControls,
  SeasonFilters,
  SeasonHighlights,
  SeasonMap,
  SeasonRaceList,
  SeasonScrollSync,
} from '@/ui/season';
import '@/ui/season/season-scroll.css';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'season' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/season',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function SeasonPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, rawSearch] = await Promise.all([params, searchParams]);
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const query = parseSeasonSearchParams(rawSearch);

  const [t, data] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: 'season' }),
    getCachedSeasonPageData(query),
  ]);

  const { items, total, page, pages } = data.races;
  const rangeStart = total === 0 ? 0 : (page - 1) * SEASON_PAGE_SIZE + 1;
  const rangeEnd = total === 0 ? 0 : Math.min(total, rangeStart + items.length - 1);
  const currentParams = {
    ...query,
    region: data.appliedRegion,
    season: data.activeSeason,
    page,
  };
  const now = new Date();
  const groupedMonths = groupRacesByMonthAndDay(items);
  const venueSlugsByMonth: Record<string, string[]> = {};
  const monthLabels: Record<string, string> = {};
  for (const month of groupedMonths) {
    venueSlugsByMonth[month.yearMonth] = [...new Set(month.days.map((d) => d.venueSlug))];
    monthLabels[month.yearMonth] = t('map.activeMonth', {
      month: formatMonthHeading(month.yearMonth, resolvedLocale),
    });
  }

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-6 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-8 [&_.text-sm]:text-[0.92rem] [&_[lang='ja']]:text-[0.92rem]">
        <div className="flex flex-col gap-3 min-[900px]:flex-row min-[900px]:items-end min-[900px]:justify-between">
          <div className="min-w-0">
            <h1
              tabIndex={-1}
              className="text-[clamp(2rem,3.6vw,2.9rem)] font-semibold text-ink"
            >
              {t('heading')}
            </h1>
            <p className="rr-prose mt-1 text-base text-muted">{t('intro')}</p>
          </div>
          <SeasonControls
            seasons={data.seasons}
            activeSeason={data.activeSeason}
            activeSeasonInfo={data.activeSeasonInfo}
            params={currentParams}
          />
        </div>

        <SeasonHighlights items={data.biggestRaceDays} now={now} />

        <SeasonScrollSync venueSlugsByMonth={venueSlugsByMonth} monthLabels={monthLabels}>
          <div className="mt-6 grid grid-cols-1 gap-6 min-[1024px]:grid-cols-[340px_minmax(0,1fr)] min-[1024px]:items-stretch min-[1024px]:gap-8">
            <aside className="min-w-0 space-y-2 min-[1024px]:border-r min-[1024px]:border-rule min-[1024px]:pr-6">
              <SeasonFilters
                params={currentParams}
                activeSeason={data.activeSeason}
                regions={data.regions}
              />
              <SeasonMap venues={data.mapVenues} params={currentParams} />
            </aside>

            <div className="min-w-0">
              <SeasonActiveSummary
                params={currentParams}
                activeSeason={data.activeSeason}
                total={total}
                rangeStart={rangeStart}
                rangeEnd={rangeEnd}
              />
              <SeasonRaceList
                items={items}
                venuesBySlug={data.venuesBySlug}
                params={currentParams}
                dayPricesBySlug={data.dayPricesBySlug}
                now={now}
              />
              {pages > 1 ? (
                <div className="mt-10 border-t border-rule pt-6">
                  <Pagination
                    pathname="/season"
                    page={page}
                    pages={pages}
                    searchParams={seasonParamsToRecord(currentParams)}
                    label={t('paginationLabel')}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </SeasonScrollSync>
      </div>
    </PageTransition>
  );
}
