import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { listAdminPackages } from '@/modules/packages';
import { AdminPackageList } from '@/ui/admin/packages/package-list';
import { buttonClasses } from '@/ui/button';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/packages', 'admin.packages');
}

export default async function AdminPackagesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const [t, res] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.packages' }),
    listAdminPackages(db(), viewer),
  ]);
  const items = res.ok ? res.value : [];

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
            {t('listHeading')}
          </h1>
          <p className="rr-prose text-base text-muted">{t('listIntro')}</p>
        </div>
        <Link href="/admin/packages/new" className={buttonClasses('primary')}>
          {t('createLink')}
        </Link>
      </header>
      <AdminPackageList packages={items} isDemoAdmin={isDemoAdminViewer(viewer)} locale={locale} />
    </div>
  );
}
