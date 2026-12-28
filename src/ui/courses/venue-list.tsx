import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import { japaneseNameFor } from '@/lib/japanese-name';
import type { VenueListItem } from '@/modules/catalog';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import { ProperName } from '@/ui/proper-name';
import { CatalogFlipList } from './catalog-flip-list';
import { formatVenueLocation } from './region-names';
import { VenueStatusBadge } from './venue-status-badge';

export interface VenueListProps {
  venues: readonly VenueListItem[];
  locale: Locale;
}

export function VenueList({ venues, locale }: VenueListProps) {
  const t = useTranslations('courses');

  return (
    <CatalogFlipList
      listId="venues"
      itemKeys={venues.map((v) => v.slug)}
      variant="rail"
      className="mt-4 list-none border-b border-rule p-0 min-[768px]:mt-6"
    >
      {venues.map((venue, index) => {
        const surfaces = venue.surface.map((s) => t(`surfaces.${s}`)).join(' · ');
        const direction = t(`directions.${venue.direction}`);
        const location = formatVenueLocation(
          venue.region,
          t(`countries.${venue.country}`),
          locale,
        );

        return (
          <li
            key={venue.slug}
            data-flip-key={venue.slug}
            data-stagger-immediate={index < 2 ? '1' : undefined}
            data-stagger-slot={index >= 2 ? String((index - 2) % 6) : undefined}
            className="border-t border-rule"
          >
            <Link
              href={`/venues/${venue.slug}`}
              transitionTypes={['nav-forward']}
              className="group grid min-h-[88px] grid-cols-[88px_minmax(0,1fr)] items-center gap-4 py-4 text-ink no-underline min-[768px]:grid-cols-[120px_minmax(0,1fr)_auto] min-[768px]:gap-7 min-[768px]:py-5"
            >
              <div className="rr-cat-mark w-[88px] shrink-0 min-[768px]:w-[120px]">
                <Course
                  surfaceOrder={sourcedSurfaceOrder(venue.slug)}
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
                    nameJa={japaneseNameFor(venue.nameJa, venue.country, locale)}
                    layout="stacked"
                    locale={locale}
                  />
                </h2>
                <p className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[0.9rem] text-muted break-words">
                  <span>{location}</span>
                  <span>{surfaces}</span>
                  <span>{direction}</span>
                  {venue.discipline !== 'gallop' ? (
                    <span>{t(`disciplines.${venue.discipline}`)}</span>
                  ) : null}
                </p>
              </div>

              <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 min-[768px]:col-start-3 min-[768px]:flex-col min-[768px]:items-end min-[768px]:gap-1">
                <VenueStatusBadge status={venue.status} />
                {venue.status === 'closed' ? (
                  <span className="text-[0.9rem] text-muted">{t('closedListNote')}</span>
                ) : venue.nextRaceDate ? (
                  <>
                    <span className="text-[0.9rem] text-ink tabular-nums">
                      {t('nextRaceDate', { date: formatShortDate(venue.nextRaceDate, locale) })}
                    </span>
                    {venue.raceCount > 0 ? (
                      <span className="text-[0.9rem] text-muted tabular-nums">
                        {t('upcomingRaceCount', { count: venue.raceCount })}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="text-[0.9rem] text-muted">{t('noUpcomingShort')}</span>
                )}
              </div>
            </Link>
          </li>
        );
      })}
    </CatalogFlipList>
  );
}
