import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { listAdminVenues, type Country, type VenueStatus } from '@/modules/admin';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { VenuesList } from '@/ui/admin/content/content-lists';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { buttonClasses } from '@/ui/button';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, firstParam, isDemoAdminViewer, parsePageParam, requireAdminPage } from '../admin-page-data';

const COUNTRIES = new Set<string>(['US', 'JP']);
const STATUSES = new Set<string>(['active', 'seasonal', 'suspended', 'closed']);

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/venues', 'admin.content.venuesPage');
}

export default async function AdminVenuesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const q = firstParam(query.q).trim() || undefined;
  const rawCountry = firstParam(query.country).trim().toUpperCase();
  const country = COUNTRIES.has(rawCountry) ? (rawCountry as Country) : undefined;
  const rawStatus = firstParam(query.status).trim();
  const status = STATUSES.has(rawStatus) ? (rawStatus as VenueStatus) : undefined;
  const page = parsePageParam(firstParam(query.page));

  const res = await listAdminVenues(db(), viewer, { q, country, status, page });
  if (!res.ok) notFound();
  const readOnly = isDemoAdminViewer(viewer);
  const t = await getTranslations({ locale, namespace: 'admin.content' });

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('venuesPage.heading')}</h1>
          <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('venuesPage.intro')}</p>
        </div>
        {readOnly ? null : (
          <Link href="/admin/venues/new" className={buttonClasses('primary')}>{t('addVenueLink')}</Link>
        )}
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="catalog" />
      ) : (
        <ImpactNotice what={t('venuesPage.impactWhat')} who={t('venuesPage.impactWho')} orders={t('venuesPage.impactOrders')} />
      )}
      <AdminFilterForm
        action="/admin/venues"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(q || country || status)}
        fields={[
          { kind: 'search', name: 'q', label: t('searchLabel'), placeholder: t('searchPlaceholder'), value: q },
          { kind: 'select', name: 'country', label: t('fields.country'), value: country, options: [{ value: 'JP', label: t('options.country.JP') }, { value: 'US', label: t('options.country.US') }] },
          { kind: 'select', name: 'status', label: t('fields.status'), value: status, options: (['active', 'seasonal', 'suspended', 'closed'] as const).map((s) => ({ value: s, label: t(`options.venueStatus.${s}`) })) },
        ]}
      />
      <p className="text-base text-muted tabular-nums">{t('totalCount', { count: res.value.total })}</p>
      <VenuesList items={res.value.items} readOnly={readOnly} />
      <AdminPagination pathname="/admin/venues" page={res.value.page} pages={res.value.pages} searchParams={query} />
    </div>
  );
}
