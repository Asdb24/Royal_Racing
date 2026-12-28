import type { Locale } from '@/i18n/routing';
import { TIMELINE_MOTION_COPY } from './timeline-motion-copy';
import type { TimelineYearStop } from './timeline-rail-math';

export interface TimelineYearBarProps {
  years: readonly TimelineYearStop[];
  locale: Locale;
}

export function TimelineYearBar({ years, locale }: TimelineYearBarProps) {
  if (years.length < 2) return null;
  const copy = TIMELINE_MOTION_COPY[locale];
  const firstYear = years[0]!.year;

  return (
    <nav
      data-testid="timeline-yearbar"
      data-stuck="false"
      data-header-visible="false"
      aria-label={copy.yearBarLabel}
      className="rr-timeline-yearbar"
    >
      <div className="rr-timeline-yearbar-inner">
        <div
          aria-hidden="true"
          className="rr-timeline-yearbar-readout hidden shrink-0 items-center gap-2 pr-3 min-[640px]:flex"
        >
          <span className="rr-timeline-yearbar-dot" />
          <span className="text-[0.9rem] font-medium text-muted">{copy.currentYearPrefix}</span>
          <span
            data-testid="timeline-active-year"
            data-year-readout="1"
            className="rr-timeline-yearbar-readout-val text-[0.95rem] font-semibold text-ink tabular-nums"
          >
            {firstYear}
          </span>
        </div>

        <ul className="rr-timeline-yearbar-list flex min-w-0 flex-1 list-none items-center gap-1 overflow-x-auto p-0">
          {years.map((stop, index) => (
            <li key={stop.year} className="shrink-0">
              <a
                href={`#${stop.anchorId}`}
                data-year={stop.year}
                data-shock={stop.hasShock ? 'true' : undefined}
                data-featured={stop.hasFeatured ? 'true' : undefined}
                data-active={index === 0 ? 'true' : 'false'}
                aria-current={index === 0 ? 'location' : undefined}
                className="rr-timeline-year-pill inline-flex min-h-[44px] min-w-[52px] items-center justify-center gap-1.5 rounded-[6px] px-3 text-[0.9rem] font-medium text-ink tabular-nums no-underline"
              >
                {stop.hasShock ? (
                  <span aria-hidden="true" className="rr-timeline-shock-pip" />
                ) : null}
                <span>{stop.year}</span>
                {stop.hasShock ? <span className="sr-only"> ({copy.shockMark})</span> : null}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div aria-hidden="true" className="rr-timeline-yearbar-track">
        <div className="rr-timeline-yearbar-progress" />
      </div>
    </nav>
  );
}
