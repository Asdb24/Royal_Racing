'use client';

import { memo } from 'react';
import { Link } from '@/i18n/navigation';
import type { StageDayView, StageStandView } from '@/ui/home/home-types';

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
    <div role="group" aria-label={label} className="mb-3 flex flex-wrap gap-1.5">
      {days.map((day, idx) => {
        const selected = idx === activeIndex;
        return (
          <button
            key={day.raceSlug}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(idx)}
            className={`inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center rounded-[6px] border px-3.5 text-sm ${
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
  label,
}: {
  stands: readonly StageStandView[];
  label: string;
}) {
  if (stands.length === 0) return null;
  return (
    <section aria-labelledby="home-stands-heading" className="mt-8">
      <h2 id="home-stands-heading" className="sr-only">
        {label}
      </h2>
      <ul className="grid list-none grid-cols-1 gap-4 p-0 min-[900px]:grid-cols-[3fr_4fr_3fr_2.4fr]">
        {stands.map((stand) => (
          <li key={stand.code}>
            <Link
              href={stand.href}
              className="flex h-full min-h-[64px] flex-col justify-between border-t-[6px] border-ink pt-3.5 pb-3 text-ink no-underline hover:underline"
            >
              <div>
                <span className="block text-[1.2rem] font-semibold">{stand.label}</span>
                <span className="mt-1 block text-muted">{stand.detail}</span>
              </div>
              <strong className="mt-2 block font-semibold text-ink tabular-nums">
                {stand.priceText}
              </strong>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
});
