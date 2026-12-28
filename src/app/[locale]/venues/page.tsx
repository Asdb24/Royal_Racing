import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedVenues, getPageDb } from '@/lib/page-data';
import { listVenues } from '@/modules/catalog';
import {
  CatalogFilterForm,
  extractRegionOptions,
  filterVenues,
  formatRegion,
  paginateVenues,
  parseVenueFilters,
  VenueList,
} from '@/ui/courses';
import { EmptyState } from '@/ui/empty-state';
import type { FilterField } from '@/ui/filter-form';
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
  const t = await getTranslations({ locale: resolvedLocale, namespace: 'courses' });

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: '/venues',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

function buildVenueFilterFields(
  t: Awaited<ReturnType<typeof getTranslations<'courses'>>>,
  effectiveFilters: ReturnType<typeof parseVenueFilters>,
  regionOptions: Array<{ value: string; label: string }>,
): FilterField[] {
  return [
    {
      kind: 'search',
      name: 'q',
      label: t('filters.search'),
      value: effectiveFilters.q,
      placeholder: t('filters.searchPlaceholder'),
    },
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
      options: regionOptions,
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
      kind: 'select',
      name: 'sort',
      label: t('sortLabel'),
      value: effectiveFilters.sort,
      allLabel: '',
      options: [
        { value: 'upcoming', label: t('sort.upcoming') },
        { value: 'name', label: t('sort.name') },
      ],
    },
  ];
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

  const allVenues =
    filters.q || filters.sort !== 'upcoming'
      ? await listVenues(await getPageDb(), { sort: filters.sort })
      : await getCachedVenues();

  const regionOptions = extractRegionOptions(allVenues, filters.country)
    .map((region) => ({ value: region, label: formatRegion(region, locale) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));

  const validRegion =
    filters.region && regionOptions.some((r) => r.value.toLowerCase() === filters.region?.toLowerCase())
      ? filters.region
      : undefined;
  const effectiveFilters = { ...filters, region: validRegion };
  const filtered = filterVenues(allVenues, effectiveFilters);
  const paginated = paginateVenues(filtered, effectiveFilters.page);

  const activeSecondaryCount = [
    effectiveFilters.country,
    effectiveFilters.region,
    effectiveFilters.status,
    effectiveFilters.surface,
    effectiveFilters.sort !== 'upcoming' ? effectiveFilters.sort : undefined,
  ].filter(Boolean).length;

  const hasActiveFilters = Boolean(activeSecondaryCount > 0 || effectiveFilters.q);
  const fields = buildVenueFilterFields(t, effectiveFilters, regionOptions);

  const paginationParams: Record<string, string | undefined> = {
    country: effectiveFilters.country,
    region: effectiveFilters.region,
    status: effectiveFilters.status,
    surface: effectiveFilters.surface,
    sort: effectiveFilters.sort !== 'upcoming' ? effectiveFilters.sort : undefined,
    q: effectiveFilters.q,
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
          action="/venues"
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
          className="mt-6 min-[768px]:mt-8"
        />
      </div>
    </PageTransition>
  );
}
