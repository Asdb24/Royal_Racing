import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { VenueEventItem } from '@/modules/catalog';
import { ProperName } from '@/ui/proper-name';
import { Silk, type SilkPattern } from '@/ui/silk';
import { SourceLink } from '@/ui/source-link';

export interface TimelineHorseSilk {
  pattern: SilkPattern;
  colorA: string;
  colorB: string;
}

export interface TimelineItemProps {
  event: VenueEventItem;
  locale: Locale;
  yearAnchorId?: string;
  decadeAnchorId?: string;
  silksByHorse: ReadonlyMap<string, TimelineHorseSilk>;
}

function localizedText(
  locale: Locale,
  en: string,
  ja: string,
  vi: string,
): string {
  if (locale === 'ja') return ja;
  if (locale === 'vi') return vi;
  return en;
}

export function TimelineItem({
  event,
  locale,
  yearAnchorId,
  decadeAnchorId,
  silksByHorse,
}: TimelineItemProps) {
  const t = useTranslations('courses');
  const title = localizedText(locale, event.titleEn, event.titleJa, event.titleVi);
  const summary = localizedText(locale, event.summaryEn, event.summaryJa, event.summaryVi);
  const body = localizedText(locale, event.bodyEn, event.bodyJa, event.bodyVi);

  return (
    <li
      id={yearAnchorId}
      data-featured={event.featured ? 'true' : undefined}
      className={
        event.featured
          ? 'rr-timeline-item border-t-[2px] border-ink pt-4'
          : 'rr-timeline-item border-t border-rule pt-4'
      }
    >
      {decadeAnchorId ? (
        <span id={decadeAnchorId} className="sr-only scroll-mt-6">
          {t('decadeFormat', { decade: Math.floor(event.year / 10) * 10 })}
        </span>
      ) : null}

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span
          data-testid="event-year"
          className={
            event.featured
              ? 'text-[1.9rem] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums'
              : 'text-[1.45rem] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums'
          }
        >
          {event.year}
        </span>
        {event.onDate ? (
          <time dateTime={event.onDate} className="text-sm text-muted tabular-nums">
            {formatShortDate(event.onDate, locale)}
          </time>
        ) : null}
        <span className="inline-flex min-h-[26px] items-center rounded-[4px] border border-field bg-surface px-2 py-0.5 text-xs font-medium text-ink">
          {t(`eventKinds.${event.kind}`)}
        </span>
        {event.featured ? (
          <span className="inline-flex min-h-[26px] items-center rounded-[4px] border border-ink bg-ink px-2 py-0.5 text-xs font-medium text-paper">
            {t('featuredLabel')}
          </span>
        ) : null}
      </div>

      <h3
        className={
          event.featured
            ? 'rr-prose mt-3 text-[1.45rem] leading-[1.2] font-semibold text-ink'
            : 'rr-prose mt-2.5 text-[1.2rem] leading-[1.25] font-semibold text-ink'
        }
      >
        {title}
      </h3>

      <p className="rr-prose mt-2 text-ink">{summary}</p>

      <details className="rr-timeline-details mt-2">
        <summary className="inline-flex min-h-[44px] items-center gap-2 rounded-[4px] pr-3 text-sm font-medium text-ink underline hover:bg-mist">
          {t('readFullStory')}
        </summary>
        <p className="rr-prose mt-2 border-l-[2px] border-rule pl-4 text-ink">
          {body}
        </p>
      </details>

      {event.horses.length > 0 ? (
        <div className="mt-3">
          <p className="text-sm text-muted">{t('relatedHorses')}</p>
          <ul className="mt-1.5 flex list-none flex-wrap gap-2 p-0">
            {event.horses.map((horse) => {
              const silk = silksByHorse.get(horse.slug);
              return (
                <li key={horse.slug}>
                  <Link
                    href={`/horses/${horse.slug}`}
                    transitionTypes={['nav-forward']}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-field bg-surface px-3 py-1 text-sm font-medium text-ink no-underline hover:bg-mist"
                  >
                    {silk ? (
                      <Silk
                        pattern={silk.pattern}
                        colorA={silk.colorA}
                        colorB={silk.colorB}
                        size="sm"
                        decorative
                      />
                    ) : null}
                    <ProperName
                      nameEn={horse.name}
                      nameJa={horse.nameJa}
                      layout="inline"
                      locale={locale}
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-2">
        <SourceLink href={event.sourceUrl} />
      </div>
    </li>
  );
}
