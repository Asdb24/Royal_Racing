import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { VenueListItem } from '@/modules/catalog';
import { Course } from '@/ui/course';
import { ProperName } from '@/ui/proper-name';
import { VenueStatusBadge } from './venue-status-badge';

export interface VenueListProps {
  venues: readonly VenueListItem[];
  locale: Locale;
}

export function VenueList({ venues, locale }: VenueListProps) {
  const t = useTranslations('courses');

  return (
    <ul className="mt-6 list-none border-b border-rule p-0">
      {venues.map((venue) => {
        const surfaces = venue.surface.map((s) => t(`surfaces.${s}`)).join(' · ');
        const direction = t(`directions.${venue.direction}`);

        return (
          <li key={venue.slug} className="border-t border-rule">
            <Link
              href={`/venues/${venue.slug}`}
              transitionTypes={['nav-forward']}
              className="group grid min-h-[88px] grid-cols-[88px_minmax(0,1fr)] items-center gap-4 py-5 text-ink no-underline min-[768px]:grid-cols-[120px_minmax(0,1fr)_auto] min-[768px]:gap-7"
            >
              <div className="w-[88px] shrink-0 min-[768px]:w-[120px]">
                <Course
                  surfaces={venue.surface}
                  direction={venue.direction}
                  size="mini"
                  decorative
                  transitionSlug={venue.slug}
                />
              </div>

              <div className="min-w-0">
                <h2 className="text-[1.25rem] leading-[1.25] font-semibold tracking-[-0.015em] break-words text-ink group-hover:underline min-[768px]:text-[1.45rem]">
                  <ProperName
                    nameEn={venue.nameEn}
                    nameJa={venue.nameJa}
                    layout="stacked"
                    locale={locale}
                  />
                </h2>
                <p className="mt-1.5 text-sm text-muted break-words">
                  <span>{venue.region}, {t(`countries.${venue.country}`)}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{surfaces}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{direction}</span>
                  {venue.discipline !== 'gallop' ? (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>{t(`disciplines.${venue.discipline}`)}</span>
                    </>
                  ) : null}
                </p>
              </div>

              <div className="col-start-2 flex flex-wrap items-center gap-2.5 min-[768px]:col-start-3 min-[768px]:flex-col min-[768px]:items-end min-[768px]:gap-1.5">
                <VenueStatusBadge status={venue.status} />
                {venue.status === 'closed' ? (
                  <span className="text-sm text-muted">{t('closedListNote')}</span>
                ) : venue.raceCount > 0 ? (
                  <span className="text-sm text-muted tabular-nums">
                    {t('raceCount', { count: venue.raceCount })}
                  </span>
                ) : null}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
