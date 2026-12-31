import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatStart } from '@/lib/dates';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import type { PackageDetail } from '@/modules/packages';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';

export function PackageDaysList({
  detail,
  locale,
}: {
  detail: PackageDetail;
  locale: Locale;
}) {
  const t = useTranslations('packages');
  const venueJa = locale === 'ja' ? detail.venueNameJa : null;

  return (
    <section aria-labelledby="bundle-days-heading" className="mt-8 border-t border-rule pt-8">
      <h2 id="bundle-days-heading" className="text-[1.4rem] font-semibold text-ink">
        {t('daysHeading')}
      </h2>
      <p className="mt-1.5 max-w-[65ch] text-base text-muted">{t('sameSeatGuarantee')}</p>

      <ol className="mt-4 list-none divide-y divide-rule border-t border-rule p-0">
        {detail.days.map((day) => {
          const start = formatStart(day.firstRaceAt, detail.venueTimezone, locale);
          const tzAbbr = formatReadableTimeZoneAbbr(day.firstRaceAt, detail.venueTimezone, locale);
          const formattedDate = formatRaceDate(day.onDate, locale);
          const dayLinkLabel = day.status === 'on_sale' ? t('bookThisDay') : t('viewThisDay');
          return (
            <li
              key={day.raceDayId}
              className="grid grid-cols-1 gap-2 py-4 min-[900px]:grid-cols-[minmax(0,0.5fr)_minmax(0,1.5fr)_minmax(0,1.1fr)] min-[900px]:items-center min-[900px]:gap-6"
            >
              <span className="text-base font-semibold text-muted tabular-nums">
                {t('dayRowLabel', { order: day.dayOrder })}
              </span>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <time dateTime={day.onDate} className="text-base font-semibold text-ink tabular-nums">
                    {formattedDate}
                  </time>
                  {day.dateStatus === 'tentative' ? <TentativeTag kind="date" /> : null}
                  {day.status !== 'on_sale' ? (
                    <span
                      className={
                        day.status === 'cancelled'
                          ? 'inline-flex min-h-[28px] items-center rounded-[4px] border border-finish bg-surface px-2 py-0.5 text-[max(16px,0.9rem)] font-medium text-finish'
                          : 'inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-mist px-2 py-0.5 text-[max(16px,0.9rem)] font-medium text-ink'
                      }
                    >
                      {t(`dayStatus.${day.status}`)}
                    </span>
                  ) : null}
                </div>
                <p className="text-base text-ink">
                  <ProperName
                    nameEn={detail.venueNameEn}
                    nameJa={venueJa}
                    layout="inline"
                    locale={locale}
                  />
                  {day.featuredRaceNameEn ? (
                    <>
                      {' · '}
                      <ProperName
                        nameEn={day.featuredRaceNameEn}
                        nameJa={locale === 'ja' ? day.featuredRaceNameJa : null}
                        layout="inline"
                        locale={locale}
                      />
                    </>
                  ) : null}
                </p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <span className="text-base text-muted tabular-nums">
                  {start.local} {tzAbbr}
                  {start.viewer !== null
                    ? ` · ${t('viewerTimeLabel', { time: formatViewerTimeWithZone(day.firstRaceAt, locale, start.viewer) })}`
                    : ''}
                </span>
                <Link
                  href={`/race-days/${day.slug}`}
                  aria-label={`${dayLinkLabel} ${formattedDate}`}
                  className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline underline-offset-4 hover:text-turf"
                >
                  {dayLinkLabel}
                </Link>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
