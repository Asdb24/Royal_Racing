import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatNumber } from '@/lib/numbers';
import type { RaceDayDetail } from '@/modules/race-days';
import { buttonClasses } from '@/ui/button';
import { ProperName } from '@/ui/proper-name';
import { Term } from '@/ui/term';

export interface RaceDayVenueGuideProps {
  day: RaceDayDetail;
}

export function RaceDayVenueGuide({ day }: RaceDayVenueGuideProps) {
  const t = useTranslations('raceDay');
  const tCourse = useTranslations('common.course');
  const locale = useLocale() as Locale;

  const surfaceText = day.venue.surface
    .map((s) => tCourse(`surfaces.${s}`))
    .join(locale === 'ja' ? '・' : ', ');

  return (
    <section aria-labelledby="venue-guide-heading" className="mt-14 border-t border-rule pt-10">
      <h2 id="venue-guide-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
        {t('venueGuideHeading')}
      </h2>

      <div className="mt-5 grid grid-cols-1 gap-6 min-[768px]:grid-cols-[minmax(0,1fr)_auto] min-[768px]:items-start">
        <dl className="grid grid-cols-1 gap-4 min-[640px]:grid-cols-2">
          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{t('summaryWhere')}</dt>
            <dd className="mt-1 font-semibold text-ink">
              <ProperName
                nameEn={day.venue.nameEn}
                nameJa={day.venue.nameJa}
                layout="stacked"
              />
            </dd>
          </div>

          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{t('venueOrganiser')}</dt>
            <dd lang={locale !== 'en' ? 'en' : undefined} className="mt-1 font-semibold text-ink">{day.venue.organiser}</dd>
          </div>

          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{t('surfaceLabel')}</dt>
            <dd className="mt-1 font-semibold text-ink">{surfaceText}</dd>
          </div>

          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{t('venueDirection')}</dt>
            <dd className="mt-1 font-semibold text-ink">
              <Term term="direction">{tCourse(`directions.${day.venue.direction}`)}</Term>
            </dd>
          </div>

          {day.venue.circumferenceM ? (
            <div className="border-t border-rule pt-3">
              <dt className="text-sm text-muted">{t('venueCircumference')}</dt>
              <dd className="mt-1 font-semibold text-ink tabular-nums">
                {locale === 'ja'
                  ? `${formatNumber(day.venue.circumferenceM, locale)}m`
                  : `${formatNumber(day.venue.circumferenceM, locale)} m`}
              </dd>
            </div>
          ) : null}

          <div className="border-t border-rule pt-3">
            <dt className="text-sm text-muted">{t('venueTimezone')}</dt>
            <dd lang={locale !== 'en' ? 'en' : undefined} className="mt-1 break-all font-semibold text-ink">{day.venue.timezone}</dd>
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
