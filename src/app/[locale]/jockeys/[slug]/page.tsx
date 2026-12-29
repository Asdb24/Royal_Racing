import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getCachedJockey } from '@/lib/page-data';
import { JockeyHeader, JockeyMounts } from '@/ui/jockeys';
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
  const [t, jockey] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: 'jockeys' }),
    slug.includes('\u0000') ? Promise.resolve(null) : getCachedJockey(slug),
  ]);

  if (!jockey) {
    const tNotFound = await getTranslations({ locale: resolvedLocale, namespace: 'notFound' });
    return {
      title: tNotFound('metaTitle'),
      description: tNotFound('metaDescription'),
      robots: { index: false, follow: false },
    };
  }

  const name = resolveProperName({
    nameEn: jockey.name,
    nameJa: jockey.nameJa,
    locale: resolvedLocale,
  }).primary;

  return buildPageMetadata({
    locale: resolvedLocale,
    pathname: `/jockeys/${jockey.slug}`,
    title: t('detailMetaTitle', { name }),
    description: t('detailMetaDescription', { name }),
  });
}

export default async function JockeyDetailPage({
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
  const jockey = await getCachedJockey(slug);

  if (!jockey) {
    notFound();
  }

  return (
    <PageTransition>
      <div className="rr-catalog-page mx-auto w-[min(1240px,100%-36px)] pb-4 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:pb-12">
        <JockeyHeader jockey={jockey} locale={locale} />
        <JockeyMounts jockey={jockey} locale={locale} />
      </div>
    </PageTransition>
  );
}
