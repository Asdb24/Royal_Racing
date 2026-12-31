import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate, formatShortDate, formatStart, viewerTimeZone } from '@/lib/dates';
import { formatDistance } from '@/lib/distance';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';
import { requireActor } from '@/modules/access';
import { getAdminRaceDay } from '@/modules/admin';
import { getAdminLotteryDetail } from '@/modules/ballot';
import { getPhase7Limits } from '@/modules/booking';
import { hasRealRaceDayActivity } from '@/modules/demo';
import { getViewer } from '@/modules/identity';
import { buttonClasses } from '@/ui/button';
import { ImpactNotice } from '@/ui/admin/impact-notice';
import { RaceDayBallotPanel } from '@/ui/admin/race-day-ballot-panel';
import { RaceDayGatePanel } from '@/ui/admin/race-day-gate-panel';
import { RaceDaySchedulePanel } from '@/ui/admin/race-day-schedule-panel';
import { RaceDayStatusPanel } from '@/ui/admin/race-day-status-panel';
import { StandPricesForm } from '@/ui/admin/stand-prices-form';
import { AdminProperName } from '@/ui/admin/admin-proper-name';
import { AdminRaceDayWaitlistPanel } from '@/ui/waitlist';
import { resolveProperName } from '@/ui/proper-name';
import { headers } from 'next/headers';
import {
  buildAdminMetadata,
  isRaceDayLockedForDemo,
  isDemoAdminViewer,
  requireAdminPage,
} from '../../admin-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const viewer = await getViewer(db(), await headers());
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) {
    return { robots: { index: false, follow: false } };
  }
  const dayRes = await getAdminRaceDay(db(), auth.value, slug);
  if (!dayRes.ok || !dayRes.value) {
    return buildAdminMetadata(resolved, `/admin/race-days/${slug}`, 'admin.raceDayDetail');
  }
  const venueLabel = resolveProperName({
    nameEn: dayRes.value.venueNameEn,
    nameJa: dayRes.value.venueNameJa,
    locale: resolved,
  }).primary;
  const dateLabel = formatShortDate(dayRes.value.onDate, resolved);
  return buildAdminMetadata(resolved, `/admin/race-days/${slug}`, 'admin.raceDayDetail', {
    title: `${venueLabel}, ${dateLabel} | Royal Racing`,
  });
}

export default async function AdminRaceDayDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: rawLocale, slug } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const viewer = await requireAdminPage();
  const result = await getAdminRaceDay(db(), viewer, slug);
  if (!result.ok || !result.value) {
    notFound();
  }

  const day = result.value;
  const [demoLocked, gateDemoLocked] = isDemoAdminViewer(viewer)
    ? await Promise.all([isRaceDayLockedForDemo(day.id), hasRealRaceDayActivity(db(), day.id)])
    : [false, false];
  const [t, tStatus, lotteryRes, phase7Limits] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.raceDayDetail' }),
    getTranslations({ locale, namespace: 'admin.status' }),
    getAdminLotteryDetail(db(), viewer, day.id),
    getPhase7Limits(db()),
  ]);
  const lottery = lotteryRes.ok ? lotteryRes.value : null;
  const ballotDemoBlocked = !lotteryRes.ok && lotteryRes.error === 'FORBIDDEN';
  const now = new Date();

  const venueLabel = resolveProperName({
    nameEn: day.venueNameEn,
    nameJa: day.venueNameJa,
    locale,
  }).primary;
  const start = formatStart(day.firstRaceAt, day.timezone, locale);
  const tzAbbr = formatReadableTimeZoneAbbr(day.firstRaceAt, day.timezone, locale);
  const viewerTzAbbr = formatReadableTimeZoneAbbr(day.firstRaceAt, viewerTimeZone(locale), locale);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/admin/race-days"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {t('backLink')}
        </Link>
        <Link
          href={`/admin/orders?raceDay=${encodeURIComponent(`${venueLabel} ${day.onDate}`)}`}
          className={buttonClasses('quiet')}
        >
          {t('viewOrdersLink', { count: day.totalOrderCount })}
        </Link>
      </div>

      <header className="flex flex-col gap-3">
        <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
          <AdminProperName nameEn={day.venueNameEn} nameJa={day.venueNameJa} locale={locale} />
        </h1>
        <p className="text-base text-ink tabular-nums">
          {formatRaceDate(day.onDate, locale)}
          {' · '}
          <span className="whitespace-nowrap">
            {start.local} {tzAbbr}
          </span>
          {start.viewer ? (
            <>
              {' '}
              <span className="whitespace-nowrap">({start.viewer} {viewerTzAbbr})</span>
            </>
          ) : null}
        </p>
        <p className="rr-prose text-base text-muted">{t('intro')}</p>
      </header>

      <ImpactNotice
        what={t('impactWhat', { status: tStatus(day.status), currency: day.currency })}
        who={t('impactWho')}
        orders={t('impactOrders', { count: day.activeOrderCount })}
      />

      <section aria-labelledby="day-races-heading" className="flex flex-col gap-4 border-t border-rule pt-6">
        <h2 id="day-races-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('racesHeading')}
        </h2>
        {day.races.length === 0 ? (
          <p className="text-base text-muted">{t('noRaces')}</p>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule list-none p-0">
            {day.races.map((race) => (
              <li
                key={race.id}
                className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-base"
              >
                <span className="font-medium text-ink">
                  <AdminProperName nameEn={race.nameEn} nameJa={race.nameJa} locale={locale} />
                </span>
                <span className="text-sm text-muted tabular-nums">
                  {[race.grade ?? race.localGrade, formatDistance(race.distanceM, locale, { country: day.country })].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <RaceDayStatusPanel day={day} cancelDemoBlocked={demoLocked && day.status !== 'finished'} />
      <RaceDaySchedulePanel
        day={day}
        soldTicketCount={day.stands.reduce((sum, s) => sum + s.soldCount, 0)}
        isDemoAdmin={isDemoAdminViewer(viewer)}
        locale={locale}
      />
      <RaceDayBallotPanel
        day={day}
        lottery={lottery}
        demoBlocked={ballotDemoBlocked}
        viewerIsDemo={viewer.isDemo === true}
        defaultClaimHours={phase7Limits.ballotClaimHours}
        now={now}
        locale={locale}
      />
      <RaceDayGatePanel day={day} demoBlocked={gateDemoLocked} />
      <AdminRaceDayWaitlistPanel stands={day.stands} offerMinutes={phase7Limits.waitlistOfferMinutes} locale={locale} />
      <StandPricesForm day={day} demoBlocked={demoLocked} />
    </div>
  );
}
