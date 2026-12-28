import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedVenues, getPageDb } from '@/lib/page-data';
import { listVenues } from '@/modules/catalog';
import {
  extractRegionOptions,
  filterVenues,
  paginateVenues,
  parseVenueFilters,
  VenueList,
} from '@/ui/courses';
import { EmptyState } from '@/ui/empty-state';
import { FilterForm, type FilterField } from '@/ui/filter-form';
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
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'courses' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/venues',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

export default async function VenuesPage({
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
  const t = await getTranslations({ locale, namespace: 'courses' });
  const filters = parseVenueFilters(rawParams);

  const allVenues = filters.q
    ? await listVenues(await getPageDb())
    : await getCachedVenues();

  const regionOptions = extractRegionOptions(allVenues, filters.country);
  const validRegion =
    filters.region && regionOptions.some((r) => r.toLowerCase() === filters.region?.toLowerCase())
      ? filters.region
      : undefined;
  const effectiveFilters = { ...filters, region: validRegion };
  const filtered = filterVenues(allVenues, effectiveFilters);
  const paginated = paginateVenues(filtered, effectiveFilters.page);

  const hasActiveFilters = Boolean(
    effectiveFilters.country ||
      effectiveFilters.region ||
      effectiveFilters.status ||
      effectiveFilters.surface ||
      effectiveFilters.q,
  );

  const fields: FilterField[] = [
    {
      kind: 'select',
      name: 'country',
      label: t('filters.country'),
      value: effectiveFilters.country,
      options: [
        { value: 'JP', label: t('countries.JP') },
        { value: 'US', label: t('countries.US') },
      ],
    },
    {
      kind: 'select',
      name: 'region',
      label: t('filters.region'),
      value: effectiveFilters.region,
      options: regionOptions.map((region) => ({ value: region, label: region })),
    },
    {
      kind: 'select',
      name: 'status',
      label: t('filters.status'),
      value: effectiveFilters.status,
      options: [
        { value: 'active', label: t('status.active') },
        { value: 'seasonal', label: t('status.seasonal') },
        { value: 'suspended', label: t('status.suspended') },
        { value: 'closed', label: t('status.closed') },
      ],
    },
    {
      kind: 'select',
      name: 'surface',
      label: t('filters.surface'),
      value: effectiveFilters.surface,
      options: [
        { value: 'turf', label: t('surfaces.turf') },
        { value: 'dirt', label: t('surfaces.dirt') },
        { value: 'synthetic', label: t('surfaces.synthetic') },
      ],
    },
    {
      kind: 'search',
      name: 'q',
      label: t('filters.search'),
      value: effectiveFilters.q,
      placeholder: t('filters.searchPlaceholder'),
    },
  ];

  const paginationParams: Record<string, string | undefined> = {
    country: effectiveFilters.country,
    region: effectiveFilters.region,
    status: effectiveFilters.status,
    surface: effectiveFilters.surface,
    q: effectiveFilters.q,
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
          action="/venues"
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

        {paginated.items.length === 0 ? (
          <EmptyState
            className="mt-6"
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={{ href: '/venues', label: t('backToList'), variant: 'quiet' }}
          />
        ) : (
          <VenueList venues={paginated.items} locale={locale} />
        )}

        <Pagination
          pathname="/venues"
          page={paginated.page}
          pages={paginated.pages}
          searchParams={paginationParams}
          className="mt-8"
        />
      </div>
    </PageTransition>
  );
}
