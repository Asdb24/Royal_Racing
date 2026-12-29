import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedHorse } from '@/lib/page-data';
import {
  HorseEvents,
  HorseHeader,
  HorseJockeys,
  HorseTitles,
} from '@/ui/horses';
import { PageTransition } from '@/ui/page-transition';
import { resolveProperName } from '@/ui/proper-name';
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
  const [t, horse] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: 'horses' }),
    slug.includes('\u0000') ? Promise.resolve(null) : getCachedHorse(slug),
  ]);

  if (!horse) {
    const tNotFound = await getTranslations({ locale: resolvedLocale, namespace: 'notFound' });
    return {
      title: tNotFound('metaTitle'),
      description: tNotFound('metaDescription'),
      robots: { index: false, follow: false },
    };
  }

  const name = resolveProperName({
    nameEn: horse.name,
    nameJa: horse.nameJa,
    locale: resolvedLocale,
  }).primary;

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: `/horses/${horse.slug}`,
    title: t('detailMetaTitle', { name }),
    description: t('detailMetaDescription', { name }),
  });
}

export default async function HorseDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const locale: Locale = hasLocale(routing.locales, rawLocale)
    ? rawLocale
    : routing.defaultLocale;
  if (slug.includes('\u0000')) {
    notFound();
  }
  const horse = await getCachedHorse(slug);

  if (!horse) {
    notFound();
  }

  return (
    <PageTransition>
      <div className="rr-catalog-page mx-auto w-[min(1240px,100%-36px)] pb-4 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:pb-12">
        <HorseHeader horse={horse} locale={locale} />
        <HorseTitles horse={horse} locale={locale} />
        <HorseJockeys horse={horse} locale={locale} />
        <HorseEvents horse={horse} locale={locale} />
      </div>
    </PageTransition>
  );
}
