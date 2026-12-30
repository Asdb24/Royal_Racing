import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { listAudit } from '@/modules/admin';
import { AdminFilterForm } from '@/ui/admin/admin-filter-form';
import { AdminPagination } from '@/ui/admin/admin-pagination';
import { AuditList } from '@/ui/admin/audit-list';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import {
  buildAdminMetadata,
  firstParam,
  parsePageParam,
  requireAdminPage,
} from '../admin-page-data';

const VALID_ENTITIES = new Set([
  'settings',
  'user',
  'race_day',
  'order',
  'refund',
  'outbox',
  'venue',
  'venue_event',
  'horse',
  'jockey',
  'import',
  'resale_listing',
]);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/audit', 'admin.audit');
}

export default async function AdminAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();

  const rawEntity = firstParam(query.entity).trim();
  const entity = VALID_ENTITIES.has(rawEntity) ? rawEntity : undefined;
  const page = parsePageParam(firstParam(query.page));

  const result = await listAudit(db(), viewer, { entity, page });
  if (!result.ok) {
    notFound();
  }

  const t = await getTranslations({ locale, namespace: 'admin.audit' });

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
        action="/admin/audit"
        submitLabel={t('filterButton')}
        hasActiveFilters={Boolean(entity)}
        fields={[
          {
            kind: 'select',
            name: 'entity',
            label: t('entityFilterLabel'),
            value: entity,
            options: [
              { value: 'settings', label: t('entities.settings') },
              { value: 'user', label: t('entities.user') },
              { value: 'race_day', label: t('entities.race_day') },
              { value: 'order', label: t('entities.order') },
              { value: 'refund', label: t('entities.refund') },
              { value: 'outbox', label: t('entities.outbox') },
              { value: 'venue', label: t('entities.venue') },
              { value: 'venue_event', label: t('entities.venue_event') },
              { value: 'horse', label: t('entities.horse') },
              { value: 'jockey', label: t('entities.jockey') },
              { value: 'import', label: t('entities.import') },
              { value: 'resale_listing', label: t('entities.resale_listing') },
            ],
          },
        ]}
      />

      <AuditList items={result.value.items} />

      <AdminPagination
        pathname="/admin/audit"
        page={result.value.page}
        pages={result.value.pages}
        searchParams={query}
      />
    </div>
  );
}
