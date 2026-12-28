import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { formatDistance } from '@/lib/distance';
import type { VenueDetail } from '@/modules/catalog';
import { SourceLink } from '@/ui/source-link';
import { Term } from '@/ui/term';

export interface VenueSpecsProps {
  venue: VenueDetail;
  locale: Locale;
}

const DT_CLASS = 'flex min-h-[44px] flex-wrap items-center gap-x-1.5 text-[0.9rem] text-muted';

export function VenueSpecs({ venue, locale }: VenueSpecsProps) {
  const t = useTranslations('courses');
  const isStraight = venue.direction === 'straight';
  const showFurlongTerm =
    locale === 'en' && venue.country === 'US' && venue.circumferenceM !== null && venue.circumferenceM < 1609;

  return (
    <section aria-labelledby="venue-specs-heading" className="border-t border-rule py-8 min-[900px]:py-10">
      <h2 id="venue-specs-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('specsHeading')}
      </h2>

      <dl className="mt-6 grid grid-cols-1 gap-x-6 gap-y-5 border-b border-rule pb-8 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-3">
        <div>
          <dt className={DT_CLASS}>{t('surfaceLabel')}</dt>
          <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
            {venue.surface.map((surface) =>
              surface === 'turf' || surface === 'dirt' ? (
                <Term key={surface} term={surface} />
              ) : (
                <span key={surface}>{t(`surfaces.${surface}`)}</span>
              ),
            )}
          </dd>
        </div>

        <div>
          <dt className={DT_CLASS}>
            <Term term="direction" />
          </dt>
          <dd className="flex min-h-[44px] items-center font-medium text-ink">
            {t(`directions.${venue.direction}`)}
          </dd>
        </div>

        <div>
          <dt className={DT_CLASS}>
            <span>{isStraight ? t('courseLengthLabel') : t('circumferenceLabel')}</span>
            {showFurlongTerm ? <Term term="furlong" /> : null}
          </dt>
          <dd className="flex min-h-[44px] items-center font-medium text-ink tabular-nums">
            {venue.circumferenceM
              ? formatDistance(venue.circumferenceM, locale, { country: venue.country })
              : '—'}
          </dd>
        </div>

        <div>
          <dt className={DT_CLASS}>{t('disciplineLabel')}</dt>
          <dd className="font-medium text-ink">
            <span>{t(`disciplines.${venue.discipline}`)}</span>
          </dd>
        </div>

        <div>
          <dt className={DT_CLASS}>{t('statusLabel')}</dt>
          <dd className="font-medium text-ink">
            <span>{t(`status.${venue.status}`)}</span>
            <span className="mt-1 block text-[0.9rem] font-normal text-muted">
              {t(`statusDescriptions.${venue.status}`)}
            </span>
          </dd>
        </div>

        <div>
          <dt className={DT_CLASS}>{t('organiserLabel')}</dt>
          <dd className="font-medium text-ink">{t(`organisers.${venue.organiser}`)}</dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-4">
        <SourceLink href={venue.sourceUrl} />
      </div>
    </section>
  );
}
