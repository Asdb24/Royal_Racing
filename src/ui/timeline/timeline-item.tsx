import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { VenueEventItem } from '@/modules/catalog';
import { resolveHorseNameJa } from '@/ui/horses';
import { ProperName } from '@/ui/proper-name';
import { Silk, type SilkPattern } from '@/ui/silk';
import { SourceLink } from '@/ui/source-link';

export interface TimelineHorseSilk {
  country: string;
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

function resolveMotionStyle(event: VenueEventItem): 'shock' | 'featured' | 'standard' {
  if (event.kind === 'shock') return 'shock';
  if (event.featured) return 'featured';
  return 'standard';
}

function TimelineItemAside({
  event,
  locale,
  motionStyle,
  silksByHorse,
}: {
  event: VenueEventItem;
  locale: Locale;
  motionStyle: 'shock' | 'featured' | 'standard';
  silksByHorse: ReadonlyMap<string, TimelineHorseSilk>;
}) {
  const t = useTranslations('courses');

  return (
    <div className="flex min-w-0 flex-col gap-3 min-[1024px]:items-start min-[1024px]:pt-1">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[0.9rem]">
        <span
          className={
            motionStyle === 'shock'
              ? 'font-semibold text-finish'
              : 'font-medium text-muted'
          }
        >
          {t(`eventKinds.${event.kind}`)}
        </span>
        {event.featured ? (
          <span className="font-semibold text-ink">{t('featuredLabel')}</span>
        ) : null}
      </div>

      {event.horses.length > 0 ? (
        <div>
          <p className="text-[0.9rem] text-muted">{t('relatedHorses')}</p>
          <ul className="mt-2 flex list-none flex-col gap-2 p-0">
            {event.horses.map((horse) => {
              const silk = silksByHorse.get(horse.slug);
              return (
                <li key={horse.slug}>
                  <Link
                    href={`/horses/${horse.slug}`}
                    transitionTypes={['nav-forward']}
                    className="inline-flex min-h-[48px] items-center gap-3 rounded-[6px] py-1 pr-2 font-medium text-ink no-underline hover:underline"
                  >
                    {silk ? (
                      <Silk
                        pattern={silk.pattern}
                        colorA={silk.colorA}
                        colorB={silk.colorB}
                        size="md"
                        decorative
                      />
                    ) : null}
                    <ProperName
                      nameEn={horse.name}
                      nameJa={resolveHorseNameJa({ country: silk?.country ?? '', nameJa: horse.nameJa }, locale)}
                      layout="stacked"
                      locale={locale}
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mt-auto">
        <SourceLink href={event.sourceUrl} />
      </div>
    </div>
  );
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
  const motionStyle = resolveMotionStyle(event);

  return (
    <li
      id={yearAnchorId}
      data-year={event.year}
      data-kind={event.kind}
      data-featured={event.featured ? 'true' : undefined}
      data-motion-style={motionStyle}
      data-reached="false"
      data-active="false"
      className={
        motionStyle === 'shock'
          ? 'rr-timeline-item border-t border-finish/60 pt-7 pb-12'
          : event.featured
            ? 'rr-timeline-item border-t border-ink pt-8 pb-14'
            : 'rr-timeline-item border-t border-rule pt-5 pb-10'
      }
    >
      <span
        aria-hidden="true"
        data-timeline-dot="1"
        data-motion-style={motionStyle}
        data-reached="false"
        data-active="false"
        className="rr-timeline-dot"
      />
      {motionStyle === 'featured' ? (
        <span aria-hidden="true" className="rr-timeline-featured-rule" />
      ) : null}
      {motionStyle === 'shock' ? (
        <span aria-hidden="true" className="rr-timeline-shock-bar" />
      ) : null}
      {decadeAnchorId ? (
        <span id={decadeAnchorId} className="sr-only scroll-mt-[calc(var(--rr-header-offset,96px)+74px)]">
          {t('decadeFormat', { decade: Math.floor(event.year / 10) * 10 })}
        </span>
      ) : null}

      <div
        data-io-reached="true"
        className="rr-timeline-item-body grid grid-cols-1 gap-5 min-[1024px]:grid-cols-[minmax(0,1.35fr)_minmax(240px,0.75fr)] min-[1024px]:gap-x-10"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span
              data-testid="event-year"
              className={
                event.featured || motionStyle === 'shock'
                  ? 'rr-history-year text-[2.25rem] leading-none font-semibold tracking-[-0.025em] text-ink tabular-nums'
                  : 'rr-history-year text-[1.5rem] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums'
              }
            >
              {event.year}
            </span>
            {event.onDate ? (
              <time dateTime={event.onDate} className="text-[0.9rem] text-muted tabular-nums">
                {formatShortDate(event.onDate, locale)}
              </time>
            ) : null}
          </div>

          <h3
            className={
              event.featured || motionStyle === 'shock'
                ? 'rr-prose mt-3.5 text-[1.55rem] leading-[1.18] font-semibold text-ink'
                : 'rr-prose mt-2.5 text-[1.25rem] leading-[1.25] font-semibold text-ink'
            }
          >
            {title}
          </h3>

          <p
            className={
              event.featured || motionStyle === 'shock'
                ? 'rr-prose mt-2.5 text-[1.06rem] leading-[1.6] text-ink'
                : 'rr-prose mt-2 text-base text-ink'
            }
          >
            {summary}
          </p>

          <details className="rr-timeline-details mt-2.5">
            <summary className="inline-flex min-h-[44px] items-center gap-2 rounded-[4px] pr-3 text-[0.9rem] font-medium text-ink underline hover:bg-mist">
              {t('readFullStory')}
            </summary>
            <p className="rr-prose mt-2 border-l-[2px] border-rule pl-4 text-base text-ink">
              {body}
            </p>
          </details>
        </div>

        <TimelineItemAside
          event={event}
          locale={locale}
          motionStyle={motionStyle}
          silksByHorse={silksByHorse}
        />
      </div>
    </li>
  );
}
