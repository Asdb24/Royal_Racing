import { asc, inArray } from 'drizzle-orm';
import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { venues } from '@/db/schema';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { AdminPackageCreateForm } from '@/ui/admin/packages/package-create-form';
import { buildAdminMetadata, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/packages/new', 'admin.packages');
}

export default async function AdminNewPackagePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  await requireAdminPage();
  const [t, venueRows] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.packages' }),
    db()
      .select({ id: venues.id, nameEn: venues.nameEn, nameJa: venues.nameJa })
      .from(venues)
      .where(inArray(venues.status, ['active', 'seasonal']))
      .orderBy(asc(venues.nameEn)),
  ]);

  return (
    <div className="space-y-6">
      <Link
        href="/admin/packages"
        className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
      >
        {t('detailBackLink')}
      </Link>
      <header className="space-y-1">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          {t('createHeading')}
        </h1>
        <p className="rr-prose text-base text-muted">{t('createIntro')}</p>
      </header>
      <AdminPackageCreateForm venues={venueRows} locale={locale} />
    </div>
  );
}
