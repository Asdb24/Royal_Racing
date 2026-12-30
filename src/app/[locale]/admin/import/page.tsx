import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { getDatasetMeta, getLatestSeason, IMPORT_DATASET_TYPES } from '@/modules/admin';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { ImportWorkflow } from '@/ui/admin/imports/import-workflow';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/import', 'admin.import');
}

export default async function AdminImportPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const t = await getTranslations({ locale, namespace: 'admin.import' });
  const latestSeason = await getLatestSeason(db());
  const datasets = IMPORT_DATASET_TYPES.map((type) => getDatasetMeta(type));

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('heading')}</h1>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="import" />
      ) : (
        <ImpactNotice what={t('impactWhat')} who={t('impactWho')} orders={t('impactOrders')} />
      )}
      <ImportWorkflow datasets={datasets} defaultSeason={latestSeason?.toString() ?? ''} readOnly={readOnly} />
    </div>
  );
}
