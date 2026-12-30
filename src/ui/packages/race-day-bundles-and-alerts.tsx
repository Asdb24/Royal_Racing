import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { listUserRaceAlerts, type RaceAlertView } from '@/modules/alerts';
import type { Viewer } from '@/modules/identity';
import { listPackagesForRaceDay } from '@/modules/packages';
import type { RaceDayDetail } from '@/modules/race-days';
import { AlertSignInNotice } from '@/ui/alerts/alert-sign-in-notice';
import { RemindMeControl } from '@/ui/alerts/remind-me-control';
import { RaceDayBundleBanner } from './race-day-bundle-banner';

function mapExistingAlert(alert: RaceAlertView | undefined) {
  if (!alert) return null;
  return {
    id: alert.id,
    flags: {
      notifyOnSale: alert.notifyOnSale,
      notifyDateConfirmed: alert.notifyDateConfirmed,
      notifyTimeChanged: alert.notifyTimeChanged,
    },
  };
}

export async function RaceDayBundlesAndAlerts({
  day,
  viewer,
  locale,
}: {
  day: RaceDayDetail;
  viewer: Viewer | null;
  locale: Locale;
}) {
  const database = db();
  const [tAlerts, bundles, userAlerts] = await Promise.all([
    getTranslations({ locale, namespace: 'alerts' }),
    listPackagesForRaceDay(database, day.id, { viewerIsDemo: viewer?.isDemo === true }),
    viewer ? listUserRaceAlerts(database, viewer.id) : Promise.resolve([]),
  ]);

  const showAlerts = day.status !== 'finished' && day.status !== 'cancelled';
  const venueName = locale === 'ja' ? (day.venue.nameJa ?? day.venue.nameEn) : day.venue.nameEn;
  const viewerState = !viewer ? 'guest' : viewer.emailVerified ? 'verified' : 'unverified';
  const returnPath = localizedPath(locale, `/race-days/${day.slug}`);
  const dayAlert = userAlerts.find((a) => a.raceDayId === day.id);
  const uniqueSeries = [
    ...new Map(day.races.map((r) => [r.seriesId, r])).values(),
  ];

  return (
    <>
      <RaceDayBundleBanner bundles={bundles} locale={locale} />
      {showAlerts ? (
        <section
          aria-labelledby="race-day-alerts-heading"
          className="mt-10 border-t border-rule pt-8"
        >
          <h2 id="race-day-alerts-heading" className="text-[1.4rem] font-semibold text-ink">
            {tAlerts('raceDaySectionHeading')}
          </h2>

          {viewerState !== 'verified' ? (
            <AlertSignInNotice viewerState={viewerState} returnPath={returnPath} />
          ) : (
            <div className="mt-4 divide-y divide-rule border-y border-rule">
              <RemindMeControl
                targetKind="race_day"
                targetId={day.id}
                targetLabel={tAlerts('targetRaceDay', {
                  date: formatRaceDate(day.onDate, locale),
                  venue: venueName,
                })}
                returnPath={returnPath}
                locale={locale}
                initialAlert={mapExistingAlert(dayAlert)}
              />
              {uniqueSeries.map((race) => {
                const name = locale === 'ja' ? (race.nameJa ?? race.nameEn) : race.nameEn;
                const existing = userAlerts.find((a) => a.raceSeriesId === race.seriesId);
                return (
                  <RemindMeControl
                    key={race.seriesId}
                    targetKind="race_series"
                    targetId={race.seriesId}
                    targetLabel={tAlerts('targetRaceSeries', { name })}
                    returnPath={returnPath}
                    locale={locale}
                    initialAlert={mapExistingAlert(existing)}
                  />
                );
              })}
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}
