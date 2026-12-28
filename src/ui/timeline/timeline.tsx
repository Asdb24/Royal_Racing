import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import type { VenueEventItem } from '@/modules/catalog';
import { EmptyState } from '@/ui/empty-state';
import {
  countEventsByKind,
  filterEventsByKind,
  isHistoryIncomplete,
  shouldShowDecadeIndex,
  type EventKind,
} from './decade-index';
import { TimelineFilters } from './timeline-filters';
import { TimelineItem, type TimelineHorseSilk } from './timeline-item';
import { extractTimelineYears } from './timeline-rail-math';
import { TimelineTrack } from './timeline-track';
import { TimelineYearBar } from './timeline-year-bar';
import './timeline.css';
import './timeline-motion.css';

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
  const hasRelatedHorses = filtered.some((event) => event.horses.length > 0);
  const yearStops = extractTimelineYears(filtered);

  const seenYears = new Set<number>();
  const seenDecades = new Set<number>();

  return (
    <section aria-labelledby="venue-timeline-heading" className="border-t border-rule pt-8 pb-4 min-[900px]:py-10">
      <div className="rr-prose">
        <h2 id="venue-timeline-heading" className="text-[1.6rem] font-semibold text-ink">
          {t('timelineHeading')}
        </h2>
        {hasRelatedHorses ? (
          <p className="mt-2 text-[0.9rem] text-muted">{t('silkTimelineNote')}</p>
        ) : null}
        {events.length === 0 ? (
          <p className="mt-4 border-l-[3px] border-ink bg-mist px-5 py-4 text-ink">
            {t('historyNoneYet')}
          </p>
        ) : incomplete ? (
          <p className="mt-4 border-l-[3px] border-ink bg-mist px-5 py-4 text-ink">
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

      {events.length > 0 && filtered.length === 0 ? (
        <EmptyState
          className="mt-10"
          title={t('timelineEmptyFilterTitle')}
          body={t('timelineEmptyFilterBody')}
          headingLevel={3}
          action={{ href: `/venues/${venueSlug}`, label: t('filterAll'), variant: 'quiet' }}
        />
      ) : filtered.length > 0 ? (
        <TimelineTrack className="mt-10">
          <TimelineYearBar years={yearStops} />

          <div className="rr-timeline-rail-wrap mt-6">
            <div aria-hidden="true" className="rr-timeline-rail">
              <div className="rr-timeline-rail-guide" />
              <div data-testid="timeline-rail-fill" className="rr-timeline-rail-fill" />
            </div>

            <ol className="rr-timeline">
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
          </div>
        </TimelineTrack>
      ) : null}
    </section>
  );
}
