import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getSupportedTimezones } from '@/lib/timezones';
import { VenueForm } from '@/ui/admin/content/venue-form';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, '/admin/venues/new', 'admin.content.venuesNew');
}

export default async function AdminVenueNewPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const t = await getTranslations({ locale, namespace: 'admin.content' });

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2">
        <Link href="/admin/venues" className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">{t('backToVenues')}</Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('venuesNew.heading')}</h1>
        <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('venuesNew.intro')}</p>
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="catalog" />
      ) : (
        <ImpactNotice what={t('venuesPage.impactWhat')} who={t('venuesPage.impactWho')} orders={t('venuesPage.impactOrders')} />
      )}
      <VenueForm timezones={getSupportedTimezones()} readOnly={readOnly} />
    </div>
  );
}
