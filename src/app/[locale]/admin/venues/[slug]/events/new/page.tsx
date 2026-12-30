import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminVenue } from '@/modules/admin';
import { VenueEventForm } from '@/ui/admin/content/venue-event-form';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { resolveProperName } from '@/ui/proper-name';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../../../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, `/admin/venues/${slug}/events/new`, 'admin.content.eventsNew');
}

export default async function AdminVenueEventNewPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const res = await getAdminVenue(db(), viewer, slug);
  if (!res.ok || !res.value) notFound();
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const venueName = resolveProperName({ nameEn: res.value.nameEn, nameJa: res.value.nameJa, locale }).primary;

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2">
        <Link href={`/admin/venues/${res.value.slug}`} className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">
          {t('backToVenue', { venue: venueName })}
        </Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{t('eventsNew.heading')}</h1>
        <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('eventsNew.intro')}</p>
      </header>
      {readOnly ? <DemoReadOnlyNotice locale={locale} scope="catalog" /> : null}
      <VenueEventForm venueSlug={res.value.slug} readOnly={readOnly} />
    </div>
  );
}
