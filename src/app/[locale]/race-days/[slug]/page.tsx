import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { getCachedRaceDay } from '@/lib/page-data';
import { PageTransition } from '@/ui/page-transition';
import {
  pickHeadlineRace,
  RaceDayHero,
  RaceDaySchedule,
  RaceDayStands,
  RaceDayVenueGuide,
} from '@/ui/race-day';
import '@/ui/race-day/race-day-scroll.css';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolvedLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const [t, day] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: 'raceDay' }),
    slug.includes('\u0000') ? Promise.resolve(null) : getCachedRaceDay(slug),
  ]);

  if (!day) {
    const tNotFound = await getTranslations({ locale: resolvedLocale, namespace: 'notFound' });
    return {
      title: tNotFound('metaTitle'),
      description: tNotFound('metaDescription'),
      robots: { index: false, follow: false },
    };
  }

  const venueName =
    resolvedLocale === 'ja' && day.venue.nameJa ? day.venue.nameJa : day.venue.nameEn;
  const headline = pickHeadlineRace(day.races);
  const raceTitle = headline
    ? resolvedLocale === 'ja' && headline.nameJa
      ? headline.nameJa
      : headline.nameEn
    : venueName;
  const title = `${raceTitle} | ${venueName} | Royal Racing`;
  const description = `${formatRaceDate(day.onDate, resolvedLocale)} · ${venueName}. ${t('metaDescription')}`;

  return {
    ...buildPageMetadata({
      locale: resolvedLocale,
      pathname: `/race-days/${day.slug}`,
      title,
      description,
    }),
    robots: { index: false, follow: false },
  };
}

export default async function RaceDayPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { slug } = await params;
  if (slug.includes('\u0000')) {
    notFound();
  }
  const day = await getCachedRaceDay(slug);
  if (!day) {
    notFound();
  }

  const now = new Date();

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-6 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-8 [&_.text-sm]:text-[0.92rem] [&_[lang='ja']]:text-[0.92rem]">
        <RaceDayHero day={day} now={now} />
        <RaceDayStands day={day} now={now} />
        <RaceDaySchedule day={day} />
        <RaceDayVenueGuide day={day} />
      </div>
    </PageTransition>
  );
}
