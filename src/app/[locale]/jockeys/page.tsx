import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedJockey, getCachedJockeys, getPageDb } from '@/lib/page-data';
import { listJockeys } from '@/modules/catalog';
import { EmptyState } from '@/ui/empty-state';
import { FilterForm, type FilterField } from '@/ui/filter-form';
import {
  type JockeyDetail,
  JockeyList,
  paginateJockeys,
  parseJockeyFilters,
} from '@/ui/jockeys';
import { PageTransition } from '@/ui/page-transition';
import { Pagination } from '@/ui/pagination';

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

  const hasActiveFilters = Boolean(filters.country || filters.q);

  const fields: FilterField[] = [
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
    {
      kind: 'search',
      name: 'q',
      label: t('filters.search'),
      value: filters.q,
      placeholder: t('filters.searchPlaceholder'),
    },
  ];

  const paginationParams: Record<string, string | undefined> = {
    country: filters.country,
    q: filters.q,
  };
  const filterKey = JSON.stringify(paginationParams);

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-12 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-16">
        <div className="rr-prose">
          <h1
            tabIndex={-1}
            className="text-[clamp(2.1rem,4vw,3.4rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-4 text-[1.08rem] text-muted">{t('intro')}</p>
        </div>

        <FilterForm
          key={filterKey}
          action="/jockeys"
          heading={t('filters.heading')}
          fields={fields}
          hasActiveFilters={hasActiveFilters}
          className="mt-8"
        />

        <p role="status" aria-live="polite" className="mt-6 text-sm text-muted tabular-nums">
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
          className="mt-8"
        />
      </div>
    </PageTransition>
  );
}
