import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { listAdminOrders, type OrderStatus } from '@/modules/admin';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { OrdersList } from '@/ui/admin/orders-list';
import {
  buildAdminMetadata,
  firstParam,
  parsePageParam,
  requireAdminPage,
} from '../admin-page-data';

const VALID_ORDER_STATUSES = new Set<string>([
  'pending',
  'paid',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
]);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/orders', 'admin.orders');
}

export default async function AdminOrdersPage({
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
  const raceDay = firstParam(query.raceDay).trim() || undefined;
  const rawStatus = firstParam(query.status).trim();
  const status = VALID_ORDER_STATUSES.has(rawStatus)
    ? (rawStatus as OrderStatus)
    : undefined;
  const page = parsePageParam(firstParam(query.page));

  const result = await listAdminOrders(db(), viewer, { q, raceDay, status, page });
  if (!result.ok) {
    notFound();
  }

  const [t, tStatus] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.orders' }),
    getTranslations({ locale, namespace: 'admin.orderStatus' }),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {t('heading')}
        </h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>

      <ImpactNotice
        what={t('impactWhat')}
        who={t('impactWho')}
        orders={t('impactOrders')}
      />

      <AdminFilterForm
        action="/admin/orders"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(q || raceDay || status)}
        fields={[
          {
            kind: 'search',
            name: 'q',
            label: t('searchLabel'),
            value: q,
            placeholder: t('searchPlaceholder'),
          },
          {
            kind: 'select',
            name: 'status',
            label: t('statusLabel'),
            value: status,
            options: [
              { value: 'pending', label: tStatus('pending') },
              { value: 'paid', label: tStatus('paid') },
              { value: 'partially_refunded', label: tStatus('partially_refunded') },
              { value: 'refunded', label: tStatus('refunded') },
              { value: 'cancelled', label: tStatus('cancelled') },
              { value: 'expired', label: tStatus('expired') },
            ],
          },
          {
            kind: 'search',
            name: 'raceDay',
            label: t('raceDayLabel'),
            value: raceDay,
            placeholder: t('raceDayPlaceholder'),
            hint: t('raceDayHint'),
          },
        ]}
      />

      <p className="text-[0.9rem] text-muted tabular-nums">
        {t('totalCount', { count: result.value.total })}
      </p>

      <OrdersList items={result.value.items} />

      <AdminPagination
        pathname="/admin/orders"
        page={result.value.page}
        pages={result.value.pages}
        searchParams={query}
      />
    </div>
  );
}
