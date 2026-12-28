import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { VenueDetail } from '@/modules/catalog';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { ProperName } from '@/ui/proper-name';
import { formatVenueLocation } from './region-names';
import { VenueStatusBadge } from './venue-status-badge';

export interface VenueHeaderProps {
  venue: VenueDetail;
  locale: Locale;
}

export function VenueHeader({ venue, locale }: VenueHeaderProps) {
  const t = useTranslations('courses');
  const location = formatVenueLocation(
    venue.region,
    t(`countries.${venue.country}`),
    locale,
  );

  return (
    <header className="pt-6 pb-8 min-[900px]:pt-8 min-[900px]:pb-10">
      <Link
        href="/venues"
        transitionTypes={['nav-back']}
        className="inline-flex min-h-[44px] items-center gap-2 text-base text-ink underline hover:bg-mist"
      >
        <span aria-hidden="true">←</span>
        <span>{t('backToList')}</span>
      </Link>

      <div className="mt-4 grid grid-cols-1 items-center gap-8 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,440px)] min-[900px]:gap-12">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <VenueStatusBadge status={venue.status} />
            <span className="text-[0.9rem] text-muted">{t(`organisers.${venue.organiser}`)}</span>
          </div>

          <h1
            tabIndex={-1}
            className="text-[clamp(2.1rem,4.4vw,3.5rem)] leading-[1.1] font-semibold break-words text-ink"
          >
            <ProperName
              nameEn={venue.nameEn}
              nameJa={japaneseNameFor(venue.nameJa, venue.country, locale)}
              layout="stacked"
              locale={locale}
            />
          </h1>

          <p className="mt-3 text-[1.05rem] text-muted">{location}</p>

          {venue.status === 'closed' ? (
            <div className="rr-prose mt-6 border-l-[3px] border-ink bg-mist px-5 py-4">
              <p className="font-semibold text-ink">{t('closedNoticeTitle')}</p>
              <p className="mt-1 text-base text-ink">{t('closedNoticeBody')}</p>
            </div>
          ) : null}

          {venue.discipline !== 'gallop' ? (
            <p className="rr-prose mt-5 border-l-[3px] border-ink pl-4 text-base text-ink">
              <strong className="font-semibold">{t(`disciplines.${venue.discipline}`)}: </strong>
              {t(`disciplineNotes.${venue.discipline}`)}
            </p>
          ) : null}
        </div>

        <div className="min-w-0">
          <Course
            surfaceOrder={sourcedSurfaceOrder(venue.slug)}
            surfaces={venue.surface}
            direction={venue.direction}
            size="full"
            transitionSlug={venue.slug}
          />
        </div>
      </div>
    </header>
  );
}
