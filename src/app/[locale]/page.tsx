import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing, type Locale } from '@/i18n/routing';
import { getLimits, getRaceDayAvailability } from '@/modules/booking';
import {
  getCachedFeaturedRaceDays,
  getCachedHorses,
  getCachedVenue,
  getPageDb,
} from '@/lib/page-data';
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
import { resolveRaceDaySaleState } from '@/ui/race-day';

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
  const [featuredRaw, usHorses, jpHorses, currentSeason] = await Promise.all([
    getCachedFeaturedRaceDays(),
    getCachedHorses({ country: 'US', sort: 'wins' }),
    getCachedHorses({ country: 'JP', sort: 'wins' }),
    getCachedCurrentSeasonSummary(),
  ]);

  const spotlightSlug = featuredRaw[0]?.venue.slug;
  const spotlightVenue = spotlightSlug ? await getCachedVenue(spotlightSlug) : null;
  let canSell = false;
  const firstDay = featuredRaw[0];
  if (firstDay) {
    const database = await getPageDb();
    const [availability, limits] = await Promise.all([
      getRaceDayAvailability(database, { slug: firstDay.raceDaySlug }),
      getLimits(database),
    ]);
    if (availability) {
      const availableSeats = availability.stands.reduce((sum, stand) => sum + stand.free, 0);
      canSell = resolveRaceDaySaleState(
        {
          status: availability.salesStatus,
          firstRaceAt: firstDay.firstRaceAt,
          standCount: availability.stands.length,
        },
        {
          now: new Date(availability.serverTime),
          salesCloseMinutes: limits.salesCloseMinutes,
          availableSeats,
        },
      ).canBuyNow;
    }
  }

  return { featuredRaw, usHorses, jpHorses, currentSeason, spotlightVenue, canSell, locale };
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
    console.error('[home] failed to load race data', error);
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
  });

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
          canSell={data.canSell}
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

        <HowToBuySection />

        {spotlight ? <HistorySpotlight spotlight={spotlight} /> : null}
      </div>
    </PageTransition>
  );
}
