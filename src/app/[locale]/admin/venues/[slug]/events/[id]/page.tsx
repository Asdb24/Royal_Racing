import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { getAdminVenueEvent } from '@/modules/admin';
import { VenueEventForm } from '@/ui/admin/content/venue-event-form';
import { buildAdminMetadata, requireAdminPage } from '../../../../admin-page-data';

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
  if (!/^\d+$/.test(rawId)) notFound();
  const res = await getAdminVenueEvent(db(), viewer, { venueSlug: slug, eventId: Number(rawId) });
  if (!res.ok || !res.value) notFound();
  const t = await getTranslations({ locale, namespace: 'admin.content' });

  return (
    <div className="flex flex-col gap-8">
      <header className="space-y-2">
        <Link href={`/admin/venues/${slug}`} className="inline-flex min-h-[44px] items-center text-base underline hover:text-turf">
          {t('backToVenue', { venue: slug })}
        </Link>
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">{res.value.titleEn}</h1>
        <p className="rr-prose text-base text-muted">{t('eventsEdit.intro')}</p>
      </header>
      <VenueEventForm venueSlug={slug} initial={res.value} />
    </div>
  );
}
