import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedVenue } from '@/lib/page-data';
import { VenueHeader, VenueSpecs, VenueStandShowcase, VenueUpcoming } from '@/ui/courses';
import { PageTransition } from '@/ui/page-transition';
import { VenueBundlesAndAlerts } from '@/ui/packages/venue-bundles-and-alerts';
import { resolveProperName } from '@/ui/proper-name';
import { parseEventKind, Timeline, type TimelineHorseSilk } from '@/ui/timeline';
import '@/ui/courses/catalog-badges.css';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolvedLocale: Locale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const [t, venue] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: 'courses' }),
    slug.includes('\u0000') ? Promise.resolve(null) : getCachedVenue(slug),
  ]);

  if (!venue) {
    const tNotFound = await getTranslations({ locale: resolvedLocale, namespace: 'notFound' });
    return {
      title: tNotFound('metaTitle'),
      description: tNotFound('metaDescription'),
      robots: { index: false, follow: false },
    };
  }

  const name = resolveProperName({
    nameEn: venue.nameEn,
    nameJa: venue.nameJa,
    locale: resolvedLocale,
  }).primary;

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: `/venues/${venue.slug}`,
    title: t('detailMetaTitle', { name }),
    description: t('detailMetaDescription', { name }),
  });
}

export default async function VenueDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale, slug }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const locale: Locale = hasLocale(routing.locales, rawLocale)
    ? rawLocale
    : routing.defaultLocale;

  if (slug.includes('\u0000')) {
    notFound();
  }

  const venue = await getCachedVenue(slug);

  if (!venue) {
    notFound();
  }

  const silksByHorse = new Map<string, TimelineHorseSilk>();
  for (const event of venue.events) {
    for (const horse of event.horses) {
      silksByHorse.set(horse.slug, {
        country: horse.country,
        pattern: horse.silkPattern,
        colorA: horse.silkColorA,
        colorB: horse.silkColorB,
      });
    }
  }

  const activeKind = parseEventKind(rawSearchParams.kind);

  return (
    <PageTransition>
      <div className="rr-catalog-page mx-auto w-[min(1240px,100%-36px)] pb-4 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:pb-12">
        <VenueHeader venue={venue} locale={locale} />
        <VenueSpecs venue={venue} locale={locale} />
        <VenueStandShowcase venue={venue} />
        <VenueUpcoming venue={venue} locale={locale} />
        <VenueBundlesAndAlerts venue={venue} locale={locale} />
        <Timeline
          venueSlug={venue.slug}
          events={venue.events}
          locale={locale}
          activeKind={activeKind}
          silksByHorse={silksByHorse}
        />
      </div>
    </PageTransition>
  );
}
