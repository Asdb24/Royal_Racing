'use client';

import { memo } from 'react';
import { Link } from '@/i18n/navigation';
import type { StageDayView, StageStandView } from '@/ui/home/home-types';
import { STAND_FOOTPRINTS, orderedStandsForDirection } from './course-track-svg';

function SelectedCheck({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="mr-1.5 shrink-0">
      <path d="M3 8.5L6.5 12L13 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const FeaturedRaceSwitcher = memo(function FeaturedRaceSwitcher({
  days,
  activeIndex,
  label,
  onSelect,
}: {
  days: readonly StageDayView[];
  activeIndex: number;
  label: string;
  onSelect: (index: number) => void;
}) {
  if (days.length <= 1) return null;
  return (
    <div
      role="group"
      aria-label={label}
      className="-mx-[18px] mb-2 flex flex-nowrap gap-1.5 overflow-x-auto px-[18px] py-2 [mask-image:linear-gradient(to_right,black_0,black_92%,transparent_100%)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-[900px]:mx-0 min-[900px]:mb-3 min-[900px]:flex-wrap min-[900px]:overflow-visible min-[900px]:px-0 min-[900px]:py-0 min-[900px]:[mask-image:none] print:mx-0 print:flex-wrap print:overflow-visible print:px-0 print:[mask-image:none]"
    >
      {days.map((day, idx) => {
        const selected = idx === activeIndex;
        return (
          <button
            key={day.raceSlug}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(idx)}
            onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
            className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center rounded-[6px] border px-3.5 text-[max(16px,0.94rem)] whitespace-nowrap ${
              selected
                ? 'border-ink bg-ink font-semibold text-paper'
                : 'border-field bg-surface font-medium text-ink hover:bg-mist'
            }`}
          >
            <SelectedCheck visible={selected} />
            <span lang={day.racePrimaryLang}>{day.displayRaceName}</span>
          </button>
        );
      })}
    </div>
  );
});

export const StageStandsGrid = memo(function StageStandsGrid({
  stands,
  direction,
  label,
}: {
  stands: readonly StageStandView[];
  direction: 'left' | 'right';
  label: string;
}) {
  if (stands.length === 0) return null;
  const ordered = orderedStandsForDirection(stands, direction);
  const colWidth = 1016 / ordered.length;

  return (
    <section aria-labelledby="home-stands-heading" className="mt-4 min-[900px]:mt-0">
      <h3 id="home-stands-heading" className="sr-only">
        {label}
      </h3>
      <svg
        data-testid="stand-connectors"
        viewBox="92 0 1016 24"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="hidden h-[24px] w-full min-[900px]:block"
      >
        {ordered.map((stand, colIdx) => {
          const fp = STAND_FOOTPRINTS[stand.code];
          const fx = direction === 'right' ? 1200 - fp.centerX : fp.centerX;
          const cx = 92 + (colIdx + 0.5) * colWidth;
          return (
            <g key={stand.code}>
              <path
                d={`M ${fx} 0 V 12 H ${cx} V 24`}
                fill="none"
                stroke="var(--color-field)"
                strokeWidth="1.2"
                vectorEffect="non-scaling-stroke"
              />
              <circle cx={fx} cy={0} r={2.8} fill="var(--color-ink)" />
            </g>
          );
        })}
      </svg>
      <ul className="grid list-none grid-cols-1 gap-3 p-0 min-[900px]:grid-cols-4 min-[900px]:gap-4">
        {ordered.map((stand) => (
          <li key={stand.code} className="print:break-inside-avoid">
            <Link
              href={stand.href}
              className="flex h-full min-h-[64px] flex-col justify-between border-t border-ink pt-2.5 pb-1.5 text-ink no-underline hover:underline"
            >
              <div>
                <span className="block text-[1.1rem] font-semibold">{stand.label}</span>
                <span className="mt-0.5 block text-[max(16px,0.94rem)] leading-[1.35] text-muted">{stand.detail}</span>
              </div>
              {stand.priceText !== null ? (
                <strong className="mt-1.5 block text-[1.05rem] font-semibold text-ink tabular-nums">
                  {stand.priceText}
                </strong>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
});
