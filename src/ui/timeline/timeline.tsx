import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import type { VenueEventItem } from '@/modules/catalog';
import { EmptyState } from '@/ui/empty-state';
import {
  buildDecadeIndex,
  countEventsByKind,
  filterEventsByKind,
  isHistoryIncomplete,
  shouldShowDecadeIndex,
  type EventKind,
} from './decade-index';
import { TimelineFilters } from './timeline-filters';
import { TimelineItem, type TimelineHorseSilk } from './timeline-item';
import './timeline.css';

export interface TimelineProps {
  venueSlug: string;
  events: readonly VenueEventItem[];
  locale: Locale;
  activeKind?: EventKind;
  silksByHorse: ReadonlyMap<string, TimelineHorseSilk>;
}

export function Timeline({
  venueSlug,
  events,
  locale,
  activeKind,
  silksByHorse,
}: TimelineProps) {
  const t = useTranslations('courses');
  const counts = countEventsByKind(events);
  const filtered = filterEventsByKind(events, activeKind);
  const incomplete = isHistoryIncomplete(events.length);
  const showDecades = shouldShowDecadeIndex(filtered.length);
  const decades = showDecades ? buildDecadeIndex(filtered) : [];
  const hasRelatedHorses = filtered.some((event) => event.horses.length > 0);

  const seenYears = new Set<number>();
  const seenDecades = new Set<number>();

  return (
    <section aria-labelledby="venue-timeline-heading" className="border-t border-rule py-10">
      <div className="rr-prose">
        <h2 id="venue-timeline-heading" className="text-[1.6rem] font-semibold text-ink">
          {t('timelineHeading')}
        </h2>
        {hasRelatedHorses ? (
          <p className="mt-2 text-sm text-muted">{t('silkTimelineNote')}</p>
        ) : null}
        {events.length === 0 ? (
          <p className="mt-4 border-t-[4px] border-ink bg-mist px-5 py-4 text-ink">
            {t('historyNoneYet')}
          </p>
        ) : incomplete ? (
          <p className="mt-4 border-t-[4px] border-ink bg-mist px-5 py-4 text-ink">
            {t('historyIncomplete')}
          </p>
        ) : null}
      </div>

      {events.length > 0 ? (
        <TimelineFilters
          venueSlug={venueSlug}
          activeKind={activeKind}
          totalCount={events.length}
          counts={counts}
        />
      ) : null}

      {showDecades && decades.length > 1 ? (
        <nav aria-label={t('decadeIndexLabel')} className="mt-6 border-y border-rule py-3">
          <ul className="flex list-none flex-wrap gap-2 p-0">
            {decades.map((entry) => (
              <li key={entry.decade}>
                <a
                  href={`#${entry.anchorId}`}
                  className="inline-flex min-h-[44px] items-center rounded-[6px] px-3 text-sm font-medium text-ink tabular-nums underline hover:bg-mist"
                >
                  {t('decadeFormat', { decade: entry.decade })}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      {events.length > 0 && filtered.length === 0 ? (
        <EmptyState
          className="mt-6"
          title={t('timelineEmptyFilterTitle')}
          body={t('timelineEmptyFilterBody')}
          headingLevel={3}
          action={{ href: `/venues/${venueSlug}`, label: t('filterAll'), variant: 'quiet' }}
        />
      ) : filtered.length > 0 ? (
        <ol className="rr-timeline mt-8">
          {filtered.map((event) => {
            const yearAnchorId = seenYears.has(event.year) ? undefined : `year-${event.year}`;
            seenYears.add(event.year);
            const decade = Math.floor(event.year / 10) * 10;
            const decadeAnchorId =
              showDecades && !seenDecades.has(decade) ? `decade-${decade}` : undefined;
            if (showDecades) seenDecades.add(decade);

            return (
              <TimelineItem
                key={event.id}
                event={event}
                locale={locale}
                yearAnchorId={yearAnchorId}
                decadeAnchorId={decadeAnchorId}
                silksByHorse={silksByHorse}
              />
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}
