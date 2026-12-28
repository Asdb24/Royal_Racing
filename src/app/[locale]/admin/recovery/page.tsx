import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { routing } from '@/i18n/routing';
import { getAdminRecoveryData } from '@/modules/admin';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { RecoveryLists } from '@/ui/admin/recovery-lists';
import { buildAdminMetadata, requireAdminPage } from '../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/recovery', 'admin.recovery');
}

export default async function AdminRecoveryPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const result = await getAdminRecoveryData(db(), viewer);
  if (!result.ok) {
    notFound();
  }

  const t = await getTranslations({ locale, namespace: 'admin.recovery' });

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

      <RecoveryLists data={result.value} />
    </div>
  );
}
