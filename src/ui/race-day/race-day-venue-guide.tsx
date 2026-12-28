import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatDistance } from '@/lib/distance';
import { formatTimeZoneDisplay } from '@/lib/timezone-display';
import type { RaceDayDetail } from '@/modules/race-days';
import { buttonClasses } from '@/ui/button';
import { ProperName } from '@/ui/proper-name';
import { Term } from '@/ui/term';

export interface RaceDayVenueGuideProps {
  day: RaceDayDetail;
}

export function RaceDayVenueGuide({ day }: RaceDayVenueGuideProps) {
  const t = useTranslations('raceDay');
  const locale = useLocale() as Locale;

  const surfaceText = day.venue.surface
    .map((s) => t(`surfaces.${s}`))
    .join(locale === 'ja' ? '・' : ', ');
  const timeZoneText = formatTimeZoneDisplay(day.firstRaceAt, day.venue.timezone, locale);

  return (
    <section aria-labelledby="venue-guide-heading" className="mt-14 border-t border-rule pt-10">
      <h2 id="venue-guide-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
        {t('venueGuideHeading')}
      </h2>

      <div className="mt-5 grid grid-cols-1 gap-6 min-[768px]:grid-cols-[minmax(0,1fr)_auto] min-[768px]:items-start">
        <dl className="grid grid-cols-1 gap-4 min-[640px]:grid-cols-2">
          <div className="border-t border-rule pt-3">
            <dt className="text-[0.92rem] text-muted">{t('summaryWhere')}</dt>
            <dd className="mt-1 text-base font-semibold text-ink [&_[lang='ja']]:text-[0.92rem]">
              <ProperName
                nameEn={day.venue.nameEn}
                nameJa={day.venue.nameJa}
                layout="stacked"
              />
            </dd>
          </div>

          <div className="border-t border-rule pt-3">
            <dt className="text-[0.92rem] text-muted">{t('venueOrganiser')}</dt>
            <dd className="mt-1 text-base font-semibold text-ink">
              {t(`organisers.${day.venue.organiser}`)}
            </dd>
          </div>

          <div className="border-t border-rule pt-3">
            <dt className="text-[0.92rem] text-muted">{t('surfaceLabel')}</dt>
            <dd className="mt-1 text-base font-semibold text-ink">{surfaceText}</dd>
          </div>

          <div className="border-t border-rule pt-3">
            <dt className="text-[0.92rem] text-muted">{t('venueDirection')}</dt>
            <dd className="mt-1 text-base font-semibold text-ink">
              <Term term="direction">{t(`directions.${day.venue.direction}`)}</Term>
            </dd>
          </div>

          {day.venue.circumferenceM ? (
            <div className="border-t border-rule pt-3">
              <dt className="text-[0.92rem] text-muted">
                {day.venue.direction === 'straight'
                  ? t('venueTrackLength')
                  : t('venueCircumference')}
              </dt>
              <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
                {formatDistance(day.venue.circumferenceM, locale, { country: day.venue.country })}
              </dd>
            </div>
          ) : null}

          <div className="border-t border-rule pt-3">
            <dt className="text-[0.92rem] text-muted">{t('venueTimezone')}</dt>
            <dd className="mt-1 text-base font-semibold text-ink">{timeZoneText}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-3">
          <Link
            href={`/venues/${day.venue.slug}`}
            transitionTypes={['nav-forward']}
            className={buttonClasses('quiet')}
          >
            {t('openVenuePage')}
          </Link>
        </div>
      </div>
    </section>
  );
}
