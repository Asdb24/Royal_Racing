import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedHorses, getPageDb } from '@/lib/page-data';
import { listHorses } from '@/modules/catalog';
import { CatalogFilterForm } from '@/ui/courses';
import { EmptyState } from '@/ui/empty-state';
import type { FilterField } from '@/ui/filter-form';
import {
  filterHorsesByStatus,
  HorseList,
  paginateHorses,
  parseHorseFilters,
} from '@/ui/horses';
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
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'horses' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/horses',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function HorsesPage({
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
  const t = await getTranslations({ locale, namespace: 'horses' });
  const filters = parseHorseFilters(rawParams);

  const queryOpts = {
    country: filters.country,
    legend: filters.legend,
    sort: filters.sort,
  };

  const rows = filters.q
    ? await listHorses(await getPageDb(), { ...queryOpts, q: filters.q })
    : await getCachedHorses(queryOpts);

  const filtered = filterHorsesByStatus(rows, filters.status);
  const paginated = paginateHorses(filtered, filters.page);

  const activeSecondaryCount = [
    filters.country,
    filters.status,
    filters.legend ? '1' : undefined,
    filters.sort !== 'name' ? filters.sort : undefined,
  ].filter(Boolean).length;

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
    {
      kind: 'select',
      name: 'status',
      label: t('filters.status'),
      value: filters.status,
      options: [
        { value: 'active', label: t('activeStatus') },
        { value: 'retired', label: t('retiredStatus') },
      ],
    },
    {
      kind: 'select',
      name: 'sort',
      label: t('sortLabel'),
      value: filters.sort,
      allLabel: '',
      options: [
        { value: 'name', label: t('sort.name') },
        { value: 'wins', label: t('sort.wins') },
        { value: 'year', label: t('sort.year') },
      ],
    },
    {
      kind: 'checkbox',
      name: 'legend',
      label: t('legendsOnly'),
      value: '1',
      checked: Boolean(filters.legend),
    },
  ];

  const paginationParams: Record<string, string | undefined> = {
    country: filters.country,
    status: filters.status,
    legend: filters.legend ? '1' : undefined,
    sort: filters.sort !== 'name' ? filters.sort : undefined,
    q: filters.q,
  };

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
          action="/horses"
          flipListId="horses"
          page={paginated.page}
          heading={t('filters.heading')}
          fields={fields}
          activeSecondaryCount={activeSecondaryCount}
          hasActiveFilters={hasActiveFilters}
          toggleLabel={t('filters.toggle')}
          toggleCountLabel={t('filters.toggleCount', { count: activeSecondaryCount })}
          className="mt-4 min-[768px]:mt-8"
        />

        <p role="status" aria-live="polite" aria-atomic="true" className="mt-4 text-[0.9rem] text-muted tabular-nums min-[768px]:mt-6">
          {paginated.total === 0
            ? t('resultsCountEmpty')
            : t('resultsCount', {
                from: paginated.from,
                to: paginated.to,
                total: paginated.total,
              })}
        </p>

        {paginated.items.length === 0 ? (
          <EmptyState
            className="mt-6"
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={{
              href: '/horses',
              label: t('backToList'),
              variant: 'quiet',
              focusIntent: { kind: 'search' },
            }}
          />
        ) : (
          <HorseList horses={paginated.items} locale={locale} />
        )}

        <Pagination
          pathname="/horses"
          page={paginated.page}
          pages={paginated.pages}
          searchParams={paginationParams}
          className="mt-6 min-[768px]:mt-8"
        />
      </div>
    </PageTransition>
  );
}
