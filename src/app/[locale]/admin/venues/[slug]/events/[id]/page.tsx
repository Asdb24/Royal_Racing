import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminVenue, getAdminVenueEvent, parsePositivePgInt4 } from '@/modules/admin';
import { VenueEventForm } from '@/ui/admin/content/venue-event-form';
import { DemoReadOnlyNotice } from '@/ui/demo';
import { resolveProperName } from '@/ui/proper-name';
import { buildAdminMetadata, isDemoAdminViewer, requireAdminPage } from '../../../../admin-page-data';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string; id: string }> }): Promise<Metadata> {
  const { locale, slug, id } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAdminMetadata(resolved, `/admin/venues/${slug}/events/${id}`, 'admin.content.eventsEdit');
}

export default async function AdminVenueEventEditPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string; id: string }>;
}) {
  const { locale: rawLocale, slug, id: rawId } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const readOnly = isDemoAdminViewer(viewer);
  const eventId = parsePositivePgInt4(rawId);
  if (eventId === null) notFound();
  const [venueRes, res] = await Promise.all([
    getAdminVenue(db(), viewer, slug),
    getAdminVenueEvent(db(), viewer, { venueSlug: slug, eventId }),
  ]);
  if (!venueRes.ok || !venueRes.value || !res.ok || !res.value) notFound();
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const venueName = resolveProperName({ nameEn: venueRes.value.nameEn, nameJa: venueRes.value.nameJa, locale }).primary;
  const eventTitle = locale === 'ja' ? res.value.titleJa : locale === 'vi' ? res.value.titleVi : res.value.titleEn;

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2">
        <Link href={`/admin/venues/${slug}`} className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">
          {t('backToVenue', { venue: venueName })}
        </Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{eventTitle}</h1>
        <p className="rr-prose text-base text-muted">{readOnly ? t('demoReadOnlyIntro') : t('eventsEdit.intro')}</p>
      </header>
      {readOnly ? <DemoReadOnlyNotice locale={locale} scope="catalog" /> : null}
      <VenueEventForm venueSlug={slug} initial={res.value} readOnly={readOnly} />
    </div>
  );
}
