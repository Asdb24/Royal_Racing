import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { listAdminResaleListings, type ResaleListingStatus } from '@/modules/resale';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { AdminResaleList } from '@/ui/admin/resale/admin-resale-list';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { FormStatusBanner } from '@/ui/form-error';
import {
  buildAdminMetadata,
  firstParam,
  isDemoAdminViewer,
  parsePageParam,
  requireAdminPage,
} from '../admin-page-data';

const VALID_STATUSES = new Set<string>([
  'listed',
  'held',
  'sold',
  'withdrawn',
  'expired',
  'cancelled_by_system',
]);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/resale', 'admin.resale');
}

export default async function AdminResalePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();

  const rawStatus = firstParam(query.status).trim();
  const status = VALID_STATUSES.has(rawStatus) ? (rawStatus as ResaleListingStatus) : undefined;
  const cancelledId = firstParam(query.cancelled).trim();
  const result = await listAdminResaleListings(db(), viewer, {
    status,
    page: parsePageParam(firstParam(query.page)),
  });
  if (!result.ok) {
    notFound();
  }

  const t = await getTranslations({ locale, namespace: 'admin.resale' });
  const hasRealListings = result.value.items.some((item) => item.demoProtected);
  const cancelledMessage =
    /^[1-9]\d{0,9}$/.test(cancelledId) ? t('cancelledBanner', { id: cancelledId }) : undefined;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {t('heading')}
        </h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>

      <FormStatusBanner message={cancelledMessage} />

      {isDemoAdminViewer(viewer) && hasRealListings ? (
        <DemoReadOnlyNotice locale={locale} scope="resale" />
      ) : null}

      <ImpactNotice
        what={t('impactWhat')}
        who={t('impactWho')}
        orders={t('impactOrders')}
      />

      <AdminFilterForm
        action="/admin/resale"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(status)}
        fields={[
          {
            kind: 'select',
            name: 'status',
            label: t('statusFilterLabel'),
            value: status,
            options: [
              { value: 'listed', label: t('status.listed') },
              { value: 'held', label: t('status.held') },
              { value: 'sold', label: t('status.sold') },
              { value: 'withdrawn', label: t('status.withdrawn') },
              { value: 'expired', label: t('status.expired') },
              { value: 'cancelled_by_system', label: t('status.cancelled_by_system') },
            ],
          },
        ]}
      />

      <p className="text-sm text-muted tabular-nums">
        {t('totalCount', { count: result.value.total })}
      </p>

      <AdminResaleList items={result.value.items} />

      <AdminPagination
        pathname="/admin/resale"
        page={result.value.page}
        pages={result.value.pages}
        searchParams={status ? { status } : undefined}
      />
    </div>
  );
}
