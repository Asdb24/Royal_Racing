import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminJockey } from '@/modules/admin';
import { JockeyForm } from '@/ui/admin/content/jockey-form';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { ProperName } from '@/ui/proper-name';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, `/admin/jockeys/${slug}`, 'admin.content.jockeysEdit');
}

export default async function AdminJockeyEditPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const res = await getAdminJockey(db(), viewer, slug);
  if (!res.ok || !res.value) notFound();
  const t = await getTranslations({ locale, namespace: 'admin.content' });

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2">
        <Link href="/admin/jockeys" className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">{t('backToJockeys')}</Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          <ProperName nameEn={res.value.name} nameJa={res.value.nameJa} locale={locale} />
        </h1>
        <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('jockeysEdit.intro')}</p>
        <Link href={`/jockeys/${res.value.slug}`} className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">{t('viewPublicPage')}</Link>
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="catalog" />
      ) : (
        <ImpactNotice what={t('jockeysPage.impactWhat')} who={t('jockeysPage.impactWho')} orders={t('jockeysPage.impactOrders')} />
      )}
      <JockeyForm initial={res.value} readOnly={readOnly} />
    </div>
  );
}
