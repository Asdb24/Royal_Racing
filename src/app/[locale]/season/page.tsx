import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import { getCachedSeasonPageData } from '@/lib/season-data';
import {
  parseSeasonSearchParams,
  seasonParamsToRecord,
} from '@/lib/season-params';
import { PageTransition } from '@/ui/page-transition';
import { Pagination } from '@/ui/pagination';
import { SeasonFilters, SeasonMap, SeasonRaceList } from '@/ui/season';

const PAGE_SIZE = 24;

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
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = total === 0 ? 0 : Math.min(total, rangeStart + items.length - 1);

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-10 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-14">
        <div className="rr-prose">
          <h1
            tabIndex={-1}
            className="text-[clamp(2.1rem,4vw,3.4rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-3 text-[1.05rem] text-muted">{t('intro')}</p>
        </div>

        <SeasonFilters
          params={{ ...query, page }}
          regions={data.regions}
          total={total}
          rangeStart={rangeStart}
          rangeEnd={rangeEnd}
        />

        <SeasonMap venues={data.mapVenues} params={{ ...query, page }} />

        <SeasonRaceList
          items={items}
          venuesBySlug={data.venuesBySlug}
          params={{ ...query, page }}
        />

        {pages > 1 ? (
          <div className="mt-10 border-t border-rule pt-6">
            <Pagination
              pathname="/season"
              page={page}
              pages={pages}
              searchParams={seasonParamsToRecord(query)}
              label={t('paginationLabel')}
            />
          </div>
        ) : null}
      </div>
    </PageTransition>
  );
}
