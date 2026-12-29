'use client';

import { useId } from 'react';
import { formatMoneyMinor } from './format-money';
import { formatLabel, type FullSeatMessages } from './labels';
import { EMPTY_STAND_FILTERS, hasActiveStandFilters, type StandFilterState } from './stand-filter-logic';
import type { CurrencyCode, SeatLocale } from './types';

export interface StandFinderProps {
  filters: StandFilterState;
  onChange: (next: StandFilterState) => void;
  priceOptions: readonly number[];
  currency: CurrencyCode;
  locale: SeatLocale;
  matchCount: number;
  labels: FullSeatMessages['finder'];
}

export function StandFinder({
  filters,
  onChange,
  priceOptions,
  currency,
  locale,
  matchCount,
  labels,
}: StandFinderProps) {
  const selectId = useId();
  const isFiltered = hasActiveStandFilters(filters);
  const matchText = formatLabel(labels.matchCount, { count: matchCount });

  return (
    <section aria-labelledby={`${selectId}-heading`} className="border-y border-rule py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id={`${selectId}-heading`} className="text-[1.15rem] font-semibold text-ink">
          {labels.heading}
        </h3>
        <p role="status" aria-live="polite" className="text-base text-muted tabular-nums">
          {matchText}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor={selectId} className="text-base font-medium text-ink">
            {labels.maxPriceLabel}
          </label>
          <select
            id={selectId}
            value={filters.maxPriceMinor === null ? '' : String(filters.maxPriceMinor)}
            onChange={(ev) =>
              onChange({
                ...filters,
                maxPriceMinor: ev.target.value ? Number.parseInt(ev.target.value, 10) : null,
              })
            }
            className="min-h-[44px] w-full max-w-full rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
          >
            <option value="">{labels.maxPriceAny}</option>
            {priceOptions.map((minor) => (
              <option key={minor} value={String(minor)}>
                {formatMoneyMinor(minor, currency, locale)}
              </option>
            ))}
          </select>
        </div>

        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-base text-ink">
          <input
            type="checkbox"
            checked={filters.coveredOnly}
            onChange={(ev) => onChange({ ...filters, coveredOnly: ev.target.checked })}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span>{labels.coveredOnly}</span>
        </label>

        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-base text-ink">
          <input
            type="checkbox"
            checked={filters.finishViewOnly}
            onChange={(ev) => onChange({ ...filters, finishViewOnly: ev.target.checked })}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span>{labels.finishViewOnly}</span>
        </label>

        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-base text-ink">
          <input
            type="checkbox"
            checked={filters.availableOnly}
            onChange={(ev) => onChange({ ...filters, availableOnly: ev.target.checked })}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span>{labels.availableOnly}</span>
        </label>

        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-base text-ink">
          <input
            type="checkbox"
            checked={filters.wheelchairOnly}
            onChange={(ev) => onChange({ ...filters, wheelchairOnly: ev.target.checked })}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span>{labels.wheelchairOnly}</span>
        </label>

        {isFiltered ? (
          <button
            type="button"
            onClick={() => onChange(EMPTY_STAND_FILTERS)}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-transparent px-4 text-base font-medium text-ink hover:bg-mist"
          >
            {labels.clearFilters}
          </button>
        ) : null}
      </div>
    </section>
  );
}
