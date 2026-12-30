import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { listUserRaceAlerts } from '@/modules/alerts';
import type { VenueDetail } from '@/modules/catalog';
import { getViewer } from '@/modules/identity';
import { listPackages } from '@/modules/packages';
import { AlertSignInNotice } from '@/ui/alerts/alert-sign-in-notice';
import { RemindMeControl } from '@/ui/alerts/remind-me-control';
import { PackageList } from './package-list';

export async function VenueBundlesAndAlerts({
  venue,
  locale,
}: {
  venue: VenueDetail;
  locale: Locale;
}) {
  const database = db();
  const hdrs = await headers();
  const hasSessionCookie = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(
    hdrs.get('cookie') ?? '',
  );
  const viewer = hasSessionCookie ? await getViewer(database, hdrs) : null;
  const [tPkg, tAlerts, bundles, userAlerts] = await Promise.all([
    getTranslations({ locale, namespace: 'packages' }),
    getTranslations({ locale, namespace: 'alerts' }),
    listPackages(database, { venueSlug: venue.slug, viewerIsDemo: viewer?.isDemo === true }),
    viewer ? listUserRaceAlerts(database, viewer.id) : Promise.resolve([]),
  ]);

  const upcomingEligible = venue.upcomingRaceDays
    .filter((d) => d.status !== 'finished' && d.status !== 'cancelled')
    .slice(0, 3);
  if (bundles.length === 0 && upcomingEligible.length === 0) return null;

  const venueName = locale === 'ja' ? (venue.nameJa ?? venue.nameEn) : venue.nameEn;
  const viewerState = !viewer ? 'guest' : viewer.emailVerified ? 'verified' : 'unverified';
  const returnPath = localizedPath(locale, `/venues/${venue.slug}`);

  return (
    <>
      {bundles.length > 0 ? (
        <section aria-labelledby="venue-bundles-heading" className="border-t border-rule py-8">
          <h2 id="venue-bundles-heading" className="text-[1.4rem] font-semibold text-ink">
            {tPkg('heading')}
          </h2>
          <div className="mt-4">
            <PackageList packages={bundles} locale={locale} headingLevel="h3" />
          </div>
        </section>
      ) : null}

      {upcomingEligible.length > 0 ? (
        <section aria-labelledby="venue-alerts-heading" className="border-t border-rule py-8">
          <h2 id="venue-alerts-heading" className="text-[1.4rem] font-semibold text-ink">
            {tAlerts('venueSectionHeading')}
          </h2>
          {viewerState !== 'verified' ? (
            <AlertSignInNotice viewerState={viewerState} returnPath={returnPath} />
          ) : (
            <div className="mt-4 divide-y divide-rule border-y border-rule">
              {upcomingEligible.map((day) => {
                const existingDay = userAlerts.find((a) => a.raceDayId === day.raceDayId);
                return (
                  <RemindMeControl
                    key={day.raceDayId}
                    targetKind="race_day"
                    targetId={day.raceDayId}
                    targetLabel={tAlerts('targetRaceDay', {
                      date: formatRaceDate(day.onDate, locale),
                      venue: venueName,
                    })}
                    returnPath={returnPath}
                    locale={locale}
                    initialAlert={
                      existingDay
                        ? {
                            id: existingDay.id,
                            flags: {
                              notifyOnSale: existingDay.notifyOnSale,
                              notifyDateConfirmed: existingDay.notifyDateConfirmed,
                              notifyTimeChanged: existingDay.notifyTimeChanged,
                            },
                          }
                        : null
                    }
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
