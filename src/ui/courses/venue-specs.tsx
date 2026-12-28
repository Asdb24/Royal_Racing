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

export function VenueSpecs({ venue, locale }: VenueSpecsProps) {
  const t = useTranslations('courses');
  const isStraight = venue.direction === 'straight';
  const showFurlongTerm =
    locale === 'en' && venue.country === 'US' && venue.circumferenceM !== null && venue.circumferenceM < 1609;

  return (
    <section aria-labelledby="venue-specs-heading" className="border-t border-rule py-10">
      <h2 id="venue-specs-heading" className="text-[1.6rem] font-semibold text-ink">
        {t('specsHeading')}
      </h2>

      <dl className="mt-6 grid grid-cols-1 gap-6 border-b border-rule pb-8 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-3">
        <div>
          <dt className="text-sm text-muted">{t('surfaceLabel')}</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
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
          <dt className="text-sm text-muted">{t('directionLabel')}</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
            <span>{t(`directions.${venue.direction}`)}</span>
            <Term term="direction" />
          </dd>
        </div>

        <div>
          <dt className="text-sm text-muted">
            {isStraight ? t('courseLengthLabel') : t('circumferenceLabel')}
          </dt>
          <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink tabular-nums">
            {venue.circumferenceM ? (
              <>
                <span>{formatDistance(venue.circumferenceM, locale, { country: venue.country })}</span>
                {showFurlongTerm ? <Term term="furlong" /> : null}
              </>
            ) : (
              '—'
            )}
          </dd>
        </div>

        <div>
          <dt className="text-sm text-muted">{t('disciplineLabel')}</dt>
          <dd className="mt-1 font-medium text-ink">
            <span>{t(`disciplines.${venue.discipline}`)}</span>
            <span className="mt-1 block text-sm font-normal text-muted">
              {t(`disciplineNotes.${venue.discipline}`)}
            </span>
          </dd>
        </div>

        <div>
          <dt className="text-sm text-muted">{t('statusLabel')}</dt>
          <dd className="mt-1 font-medium text-ink">
            <span>{t(`status.${venue.status}`)}</span>
            <span className="mt-1 block text-sm font-normal text-muted">
              {t(`statusDescriptions.${venue.status}`)}
            </span>
          </dd>
        </div>

        <div>
          <dt className="text-sm text-muted">{t('organiserLabel')}</dt>
          <dd className="mt-1 font-medium text-ink">{t(`organisers.${venue.organiser}`)}</dd>
        </div>
      </dl>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-muted">{t('sourceLabel')}</p>
        <SourceLink href={venue.sourceUrl} />
      </div>
    </section>
  );
}
