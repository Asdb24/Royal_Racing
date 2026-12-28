import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatDistance } from '@/lib/distance';
import { formatTimeZoneDisplay } from '@/lib/timezone-display';
import type { RaceDayDetail } from '@/modules/race-days';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { resolveSecondaryJaName } from '@/ui/season/season-display';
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
  const secondaryVenueJa = resolveSecondaryJaName(day.venue.nameJa, day.venue.country, locale);
  const isStraight = day.venue.direction === 'straight';
  const specialDiscipline = day.races.some((r) => r.discipline === 'banei')
    ? 'banei'
    : day.races.length > 0 && day.races.every((r) => r.discipline === 'harness')
      ? 'harness'
      : null;

  return (
    <section aria-labelledby="venue-guide-heading" className="mt-14 border-t border-rule pt-10">
      <h2 id="venue-guide-heading" className="text-[clamp(1.5rem,2.6vw,2.1rem)] font-semibold text-ink">
        {t('venueGuideHeading')}
      </h2>

      <div className="mt-5 grid grid-cols-1 gap-6 min-[768px]:grid-cols-[minmax(0,1fr)_auto] min-[768px]:items-start">
        <Reveal variant="rise" stagger as="dl" className="grid grid-cols-1 gap-4 min-[640px]:grid-cols-2">
          <div className="border-t border-rule pt-3">
            <dt className="text-[0.92rem] text-muted">{t('summaryWhere')}</dt>
            <dd className="mt-1 text-base font-semibold text-ink [&_[lang='ja']]:text-[0.92rem]">
              <ProperName
                nameEn={day.venue.nameEn}
                nameJa={secondaryVenueJa}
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
            <dt className="text-[0.92rem] text-muted">
              {isStraight ? t('venueCourseLayout') : t('venueDirection')}
            </dt>
            <dd className="mt-1 text-base font-semibold text-ink">
              {isStraight ? (
                t('directions.straight')
              ) : (
                <Term term="direction">{t(`directions.${day.venue.direction}`)}</Term>
              )}
            </dd>
          </div>

          {specialDiscipline ? (
            <div className="border-t border-rule pt-3 min-[640px]:col-span-2">
              <dt className="text-[0.92rem] text-muted">{t('venueRacingType')}</dt>
              <dd className="rr-prose mt-1 text-base text-ink">
                {t(`disciplineNotes.${specialDiscipline}`)}
              </dd>
            </div>
          ) : null}

          {day.venue.circumferenceM ? (
            <div className="border-t border-rule pt-3">
              <dt className="text-[0.92rem] text-muted">
                {isStraight ? t('venueTrackLength') : t('venueCircumference')}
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
        </Reveal>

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
