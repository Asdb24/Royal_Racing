import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedJockey, getCachedJockeys, getPageDb } from '@/lib/page-data';
import { listJockeys } from '@/modules/catalog';
import { CatalogFilterForm } from '@/ui/courses';
import { EmptyState } from '@/ui/empty-state';
import type { FilterField } from '@/ui/filter-form';
import {
  type JockeyDetail,
  JockeyList,
  paginateJockeys,
  parseJockeyFilters,
} from '@/ui/jockeys';
import { PageTransition } from '@/ui/page-transition';
import { Pagination } from '@/ui/pagination';
import '@/ui/courses/catalog-badges.css';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'jockeys' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/jockeys',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function JockeysPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, rawParams] = await Promise.all([params, searchParams]);
  const locale: Locale = hasLocale(routing.locales, rawLocale)
    ? rawLocale
    : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'jockeys' });
  const filters = parseJockeyFilters(rawParams);

  const rows = filters.q
    ? await listJockeys(await getPageDb(), { country: filters.country, q: filters.q })
    : await getCachedJockeys({ country: filters.country });

  const paginated = paginateJockeys(rows, filters.page);
  const details = (
    await Promise.all(paginated.items.map((jockey) => getCachedJockey(jockey.slug)))
  ).filter((item): item is JockeyDetail => item !== null);

  const activeSecondaryCount = filters.country ? 1 : 0;
  const hasActiveFilters = Boolean(activeSecondaryCount > 0 || filters.q);

  const fields: FilterField[] = [
    {
      kind: 'search',
      name: 'q',
      label: t('filters.search'),
      value: filters.q,
      placeholder: t('filters.searchPlaceholder'),
    },
    {
      kind: 'select',
      name: 'country',
      label: t('filters.country'),
      value: filters.country,
      options: [
        { value: 'JP', label: t('countries.JP') },
        { value: 'US', label: t('countries.US') },
      ],
    },
  ];

  const paginationParams: Record<string, string | undefined> = {
    country: filters.country,
    q: filters.q,
  };
  const filterKey = JSON.stringify(paginationParams);

  return (
    <PageTransition>
      <div className="rr-catalog-page mx-auto w-[min(1240px,100%-36px)] pt-6 pb-4 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:pt-14 min-[900px]:pb-12">
        <div className="rr-prose">
          <h1
            tabIndex={-1}
            className="text-[clamp(1.9rem,4vw,3.4rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-2 text-base text-muted min-[768px]:mt-4 min-[768px]:text-[1.08rem]">
            {t('intro')}
          </p>
        </div>

        <CatalogFilterForm
          key={filterKey}
          action="/jockeys"
          heading={t('filters.heading')}
          fields={fields}
          activeSecondaryCount={activeSecondaryCount}
          hasActiveFilters={hasActiveFilters}
          toggleLabel={t('filters.toggle')}
          toggleCountLabel={t('filters.toggleCount', { count: activeSecondaryCount })}
          className="mt-4 min-[768px]:mt-8"
        />

        <p role="status" aria-live="polite" className="mt-4 text-[0.9rem] text-muted tabular-nums min-[768px]:mt-6">
          {paginated.total === 0
            ? t('resultsCountEmpty')
            : t('resultsCount', {
                from: paginated.from,
                to: paginated.to,
                total: paginated.total,
              })}
        </p>

        {details.length === 0 ? (
          <EmptyState
            className="mt-6"
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={{ href: '/jockeys', label: t('backToList'), variant: 'quiet' }}
          />
        ) : (
          <JockeyList jockeys={details} locale={locale} />
        )}

        <Pagination
          pathname="/jockeys"
          page={paginated.page}
          pages={paginated.pages}
          searchParams={paginationParams}
          className="mt-6 min-[768px]:mt-8"
        />
      </div>
    </PageTransition>
  );
}
