import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminVenue } from '@/modules/admin';
import { getSupportedTimezones } from '@/lib/timezones';
import { VenueEventsList } from '@/ui/admin/content/content-lists';
import { VenueForm } from '@/ui/admin/content/venue-form';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { buttonClasses } from '@/ui/button';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { ProperName } from '@/ui/proper-name';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, `/admin/venues/${slug}`, 'admin.content.venuesEdit');
}

export default async function AdminVenueEditPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const res = await getAdminVenue(db(), viewer, slug);
  if (!res.ok || !res.value) notFound();
  const t = await getTranslations({ locale, namespace: 'admin.content' });

  return (
    <div className="flex flex-col gap-10">
      <header className="space-y-2">
        <Link href="/admin/venues" className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">{t('backToVenues')}</Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          <ProperName nameEn={res.value.nameEn} nameJa={res.value.nameJa} locale={locale} />
        </h1>
        <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('venuesEdit.intro')}</p>
        <Link href={`/venues/${res.value.slug}`} className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">{t('viewPublicPage')}</Link>
      </header>
      {readOnly ? (
        <DemoReadOnlyNotice locale={locale} scope="catalog" />
      ) : (
        <ImpactNotice what={t('venuesPage.impactWhat')} who={t('venuesPage.impactWho')} orders={t('venuesPage.impactOrders')} />
      )}
      <VenueForm initial={res.value} timezones={getSupportedTimezones()} readOnly={readOnly} />

      <section aria-labelledby="venue-events-heading" className="flex flex-col gap-4 border-t border-rule pt-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="venue-events-heading" className="text-[1.5rem] font-semibold text-ink">
            {t('eventsHeading', { count: res.value.events.length })}
          </h2>
          {readOnly ? null : (
            <Link href={`/admin/venues/${res.value.slug}/events/new`} className={buttonClasses('primary')}>
              {t('addEventLink')}
            </Link>
          )}
        </div>
        <VenueEventsList venueSlug={res.value.slug} items={res.value.events} readOnly={readOnly} />
      </section>
    </div>
  );
}
