import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { listAdminJockeys, type Country } from '@/modules/admin';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { JockeysList } from '@/ui/admin/content/content-lists';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { buttonClasses } from '@/ui/button';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, firstParam, isDemoAdminViewer, parsePageParam, requireAdminPage } from '../admin-page-data';

const COUNTRIES = new Set<string>(['US', 'JP']);

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/jockeys', 'admin.content.jockeysPage');
}

export default async function AdminJockeysPage({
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
  const page = parsePageParam(firstParam(query.page));

  const res = await listAdminJockeys(db(), viewer, { q, country, page });
  if (!res.ok) notFound();
  const readOnly = isDemoAdminViewer(viewer);
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const tCatalog = await getTranslations({ locale, namespace: 'jockeys' });

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('jockeysPage.heading')}</h1>
          <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('jockeysPage.intro')}</p>
        </div>
        {readOnly ? null : (
          <Link href="/admin/jockeys/new" className={buttonClasses('primary')}>{t('addJockeyLink')}</Link>
        )}
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="catalog" />
      ) : (
        <ImpactNotice what={t('jockeysPage.impactWhat')} who={t('jockeysPage.impactWho')} orders={t('jockeysPage.impactOrders')} />
      )}
      <AdminFilterForm
        action="/admin/jockeys"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(q || country)}
        fields={[
          { kind: 'search', name: 'q', label: t('searchLabel'), placeholder: tCatalog('filters.searchPlaceholder'), value: q },
          { kind: 'select', name: 'country', label: t('fields.country'), value: country, options: [{ value: 'JP', label: t('options.country.JP') }, { value: 'US', label: t('options.country.US') }] },
        ]}
      />
      <p className="text-base text-muted tabular-nums">{t('totalCount', { count: res.value.total })}</p>
      <JockeysList items={res.value.items} readOnly={readOnly} />
      <AdminPagination pathname="/admin/jockeys" page={res.value.page} pages={res.value.pages} searchParams={query} />
    </div>
  );
}
