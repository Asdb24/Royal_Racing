import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { HorseForm } from '@/ui/admin/content/horse-form';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/horses/new', 'admin.content.horsesNew');
}

export default async function AdminHorseNewPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const t = await getTranslations({ locale, namespace: 'admin.content' });

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2">
        <Link href="/admin/horses" className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">{t('backToHorses')}</Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('horsesNew.heading')}</h1>
        <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('horsesNew.intro')}</p>
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="catalog" />
      ) : (
        <ImpactNotice what={t('horsesPage.impactWhat')} who={t('horsesPage.impactWho')} orders={t('horsesPage.impactOrders')} />
      )}
      <HorseForm readOnly={readOnly} />
    </div>
  );
}
