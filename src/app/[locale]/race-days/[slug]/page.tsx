import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { buildPageMetadata } from '@/i18n/metadata';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { getCachedRaceDay, getPageDb } from '@/lib/page-data';
import { getLotteryByRaceDayId } from '@/modules/ballot';
import { getLimits, getRaceDayAvailability, type StandCode } from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import { PageTransition } from '@/ui/page-transition';
import { RaceDayBundlesAndAlerts } from '@/ui/packages/race-day-bundles-and-alerts';
import {
  pickHeadlineRace,
  RaceDayHero,
  resolveBallotHeroCta,
  RaceDaySchedule,
  RaceDayStands,
  RaceDayVenueGuide,
} from '@/ui/race-day';
import '@/ui/race-day/race-day-scroll.css';
import { holdBestSeatsAction, holdGeneralAction, holdSeatsAction } from './actions';
import {
  holdBallotGeneralAction,
  holdBallotGeneralFormAction,
  holdBallotSeatsAction,
  holdBallotSeatsFormAction,
} from './ballot-hold-actions';
import { holdGeneralFormAction, holdSeatsFormAction } from './form-actions';
import { loadActiveHoldForViewer } from './hold-bar-data';
import { loadRaceDayWaitlistDetails } from '@/app/[locale]/(account)/account/waitlist/waitlist-data';
import { countAvailableResaleForRaceDay } from '@/app/[locale]/resale/resale-market-data';
import { MarketRaceDayLink } from '@/ui/resale/market-race-day-link';

function firstStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? (val[0] ?? '') : (val ?? '');
}

function parseStandParam(raw: string): StandCode | undefined {
  return raw === 'bend' || raw === 'main' || raw === 'finish' || raw === 'standing'
    ? raw
    : undefined;
}

function parseIdList(raw: string, maxTickets: number): number[] {
  if (!raw) return [];
  return [...new Set(
    raw
      .split(',')
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 1),
  )].slice(0, Math.max(1, maxTickets));
}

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
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale, slug }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  if (slug.includes('\u0000')) {
    notFound();
  }
  const day = await getCachedRaceDay(slug);
  if (!day) {
    notFound();
  }

  const requestedStand = parseStandParam(firstStr(query.stand));
  const initialStandCode =
    requestedStand && day.stands.some((s) => s.code === requestedStand)
      ? requestedStand
      : day.stands[0]?.code ?? 'main';

  const database = await getPageDb();
  const hdrs = await headers();
  const hasSessionCookie = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(hdrs.get('cookie') ?? '');
  const viewer = hasSessionCookie ? await getViewer(database, hdrs) : null;
  const [limits, activeHold, lottery, waitlistData, resaleCount] = await Promise.all([
    getLimits(database),
    loadActiveHoldForViewer(),
    getLotteryByRaceDayId(database, day.id, { viewerId: viewer?.id }),
    loadRaceDayWaitlistDetails(database, { raceDayId: day.id, viewerId: viewer?.id, locale }),
    countAvailableResaleForRaceDay(database, day.id, { viewerIsDemo: viewer?.isDemo === true }),
  ]);
  const winnerStandCode =
    lottery?.status === 'claim_window' &&
    lottery.viewerEntry?.status === 'won' &&
    day.stands.some((s) => s.code === lottery.viewerEntry!.standCode)
      ? lottery.viewerEntry.standCode
      : undefined;
  const effectiveStandCode = winnerStandCode ?? initialStandCode;
  const availability = await getRaceDayAvailability(database, {
    slug: day.slug,
    standCode: day.stands.length > 0 ? effectiveStandCode : undefined,
    viewerId: viewer?.id,
  });

  const now = availability ? new Date(availability.serverTime) : new Date();
  const availableSeats = availability
    ? availability.stands.reduce((sum, s) => sum + s.free, 0)
    : undefined;
  const saleContext = {
    now,
    salesCloseMinutes: limits.salesCloseMinutes,
    availableSeats,
  };
  const viewerState = !viewer ? 'guest' : viewer.emailVerified ? 'verified' : 'unverified';
  const initialSeatIds = parseIdList(firstStr(query.seats), limits.ticketsPerDay);
  const initialTakenIds = parseIdList(firstStr(query.taken), limits.ticketsPerDay);
  const initialErrorCode = firstStr(query.holdError) || null;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-6 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-8 [&_.text-sm]:text-[0.92rem] [&_[lang='ja']]:text-[0.92rem]">
        <RaceDayHero day={day} now={now} saleContext={saleContext} ballotCta={resolveBallotHeroCta(lottery, now)} />
        <RaceDayStands
          day={day}
          saleContext={saleContext}
          initialStandCode={effectiveStandCode}
          initialStands={availability?.stands ?? []}
          initialSeats={availability?.seats ?? []}
          initialServerTime={availability?.serverTime ?? now.toISOString()}
          initialSalesStatus={availability?.salesStatus ?? 'closed'}
          initialSeatIds={initialSeatIds}
          initialErrorCode={initialErrorCode}
          initialTakenIds={initialTakenIds}
          initialHoldOrder={activeHold.order}
          initialHoldServerTime={activeHold.serverTime || null}
          maxTickets={limits.ticketsPerDay}
          holdMinutes={limits.holdMinutes}
          viewerState={viewerState}
          viewerIsDemo={viewer?.isDemo === true}
          ballot={lottery}
          waitlistData={waitlistData}
          onHoldSeats={holdSeatsAction}
          onHoldGeneral={holdGeneralAction}
          onHoldBestSeats={holdBestSeatsAction}
          onHoldSeatsForm={holdSeatsFormAction}
          onHoldGeneralForm={holdGeneralFormAction}
          onHoldBallotSeats={holdBallotSeatsAction}
          onHoldBallotGeneral={holdBallotGeneralAction}
          onHoldBallotSeatsForm={holdBallotSeatsFormAction}
          onHoldBallotGeneralForm={holdBallotGeneralFormAction}
        />
        <MarketRaceDayLink count={resaleCount} raceDaySlug={day.slug} />
        <RaceDaySchedule day={day} />
        <RaceDayBundlesAndAlerts day={day} viewer={viewer} locale={locale} />
        <RaceDayVenueGuide day={day} />
      </div>
    </PageTransition>
  );
}
