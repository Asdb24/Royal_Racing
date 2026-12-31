import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { logEvent } from '@/lib/logger';
import {
  getCachedFeaturedRaceDays,
  getCachedHorses,
  getCachedVenue,
  getPageDb,
  loadPublicBookingLimits,
} from '@/lib/page-data';
import { loadCanSellBySlug } from './home-can-sell';
import { readServerDisplayPrefs } from '@/ui/display-prefs-server';
import {
  FeaturedDaysSection,
  HistorySpotlight,
  HomeErrorState,
  HowToBuySection,
  buildHistorySpotlight,
  buildStageDays,
  getCachedCurrentSeasonSummary,
  parseHomeCountryFilter,
  selectRaceLineup,
} from '@/ui/home';
import { CourseScrollScene } from '@/ui/motion';
import { PageTransition } from '@/ui/page-transition';
import { RaceStage } from '@/ui/race';

interface HomePageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  params,
}: Pick<HomePageProps, 'params'>): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale: Locale = hasLocale(routing.locales, rawLocale)
    ? rawLocale
    : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'metadata' });

  return buildPageMetadata({
    locale,
    pathname: '/',
    title: t('title'),
    description: t('description'),
  });
}

async function loadHomeData(locale: Locale) {
  const [featuredRaw, usHorses, jpHorses, currentSeason, limits] = await Promise.all([
    getCachedFeaturedRaceDays(),
    getCachedHorses({ country: 'US', sort: 'wins' }),
    getCachedHorses({ country: 'JP', sort: 'wins' }),
    getCachedCurrentSeasonSummary(),
    loadPublicBookingLimits(),
  ]);

  const spotlightSlug = featuredRaw[0]?.venue.slug;
  const spotlightVenue = spotlightSlug ? await getCachedVenue(spotlightSlug) : null;
  const database = featuredRaw.length > 0 ? await getPageDb() : null;
  const canSellBySlug = database
    ? await loadCanSellBySlug(
        database,
        featuredRaw.map((d) => d.raceDaySlug),
      )
    : {};

  return { featuredRaw, usHorses, jpHorses, currentSeason, spotlightVenue, canSellBySlug, limits, locale };
}

export default async function HomePage({ params, searchParams }: HomePageProps) {
  const [{ locale: rawLocale }, rawSearch, prefs] = await Promise.all([
    params,
    searchParams,
    readServerDisplayPrefs(),
  ]);
  const locale: Locale = hasLocale(routing.locales, rawLocale)
    ? rawLocale
    : routing.defaultLocale;
  const countryFilter = parseHomeCountryFilter(rawSearch.country);

  let data: Awaited<ReturnType<typeof loadHomeData>>;
  try {
    data = await loadHomeData(locale);
  } catch (error) {
    logEvent('error', 'home.load_failed', { error });
    return (
      <PageTransition>
        <HomeErrorState />
      </PageTransition>
    );
  }

  const [tHome, tCourse] = await Promise.all([
    getTranslations({ locale, namespace: 'home' }),
    getTranslations({ locale, namespace: 'common.course' }),
  ]);

  const stageDays = buildStageDays(data.featuredRaw, locale, {
    names: {
      bend: tCourse('stands.bend'),
      main: tCourse('stands.main'),
      finish: tCourse('stands.finish'),
      standing: tCourse('stands.standing'),
    },
    details: {
      bend: tHome('standDetails.bend'),
      main: tHome('standDetails.main'),
      finish: tHome('standDetails.finish'),
      standing: tHome('standDetails.standing'),
    },
    fromPrice: (price) => tHome('fromPrice', { price }),
  }, data.canSellBySlug);

  const filteredDays = countryFilter
    ? stageDays.filter((d) => d.country === countryFilter)
    : stageDays;

  const runnersByCountry = {
    US: selectRaceLineup(data.usHorses, 8, locale),
    JP: selectRaceLineup(data.jpHorses, 8, locale),
  };

  const spotlight = buildHistorySpotlight(data.spotlightVenue, locale, 5);
  const primaryDay = stageDays[0] ?? null;
  const sceneSteps = primaryDay
    ? primaryDay.stands.map((stand) => ({
        code: stand.code,
        name: stand.label,
        sentence: stand.detail,
        priceText: stand.priceText,
        href: stand.href,
      }))
    : [];

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] min-[900px]:w-[min(1240px,100%-48px)]">
        <RaceStage
          days={stageDays}
          runnersByCountry={runnersByCountry}
          initialMotionOff={prefs.motion === 'off'}
          canSell={stageDays[0]?.canSell ?? false}
        />

        {primaryDay && sceneSteps.length > 0 ? (
          <CourseScrollScene
            surfaces={spotlight?.surfaces ?? [primaryDay.surface]}
            surfaceOrder={spotlight?.surfaceOrder}
            direction={primaryDay.direction}
            courseLabel={tHome('courseScene.courseLabel', {
              venue: primaryDay.displayVenueName,
            })}
            sceneLabel={tHome('courseScene.sceneLabel')}
            heading={tHome('courseScene.heading')}
            headingAs="h2"
            headingId="home-course-scene-heading"
            overviewNote={tHome('courseScene.overviewNote')}
            steps={sceneSteps}
            heightVh={220}
            className="mt-16 border-t border-rule pt-6 min-[900px]:mt-20"
          />
        ) : null}

        <FeaturedDaysSection
          days={filteredDays}
          locale={locale}
          activeCountry={countryFilter}
          seasonYear={data.currentSeason?.seasonYear ?? null}
          seasonRaceCount={data.currentSeason?.raceCount ?? 0}
        />

        <HowToBuySection holdMinutes={data.limits.holdMinutes} />

        {spotlight ? <HistorySpotlight spotlight={spotlight} /> : null}
      </div>
    </PageTransition>
  );
}
