'use client';

import { useId, useState } from 'react';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { SubmitButton } from '@/ui/submit-button';
import { formatMoneyMinor } from './format-money';
import type { FullSeatMessages } from './labels';
import type { CurrencyCode, SeatLocale, StandCode, StandSummary } from './types';

export interface BestSeatsPickerProps {
  stands: readonly StandSummary[];
  currency: CurrencyCode;
  locale: SeatLocale;
  labels: FullSeatMessages['bestSeats'];
  maxTickets?: number;
  submitting: boolean;
  message: { kind: 'error' | 'success'; text: string; suggestion?: string } | null;
  onSubmit: (input: {
    count: number;
    maxPriceMinor?: number;
    standCode?: StandCode;
    wheelchair?: boolean;
  }) => void;
}

export function BestSeatsPicker({
  stands,
  currency,
  locale,
  labels,
  maxTickets = DEFAULT_BOOKING_LIMITS.ticketsPerDay,
  submitting,
  message,
  onSubmit,
}: BestSeatsPickerProps) {
  const idPrefix = useId();
  const reservedStands = stands.filter((s) => s.kind === 'reserved');
  const priceOptions = [...new Set(reservedStands.map((s) => s.priceMinor))].sort((a, b) => a - b);
  const partyOptions = Array.from({ length: Math.max(1, maxTickets) }, (_, i) => i + 1);

  const [count, setCount] = useState(Math.min(2, partyOptions.length));
  const [maxPrice, setMaxPrice] = useState('');
  const [standCode, setStandCode] = useState('');
  const [wheelchair, setWheelchair] = useState(false);

  if (reservedStands.length === 0) return null;

  return (
    <section
      aria-labelledby={`${idPrefix}-heading`}
      data-testid="best-seats-picker"
      className="mt-8 border-y border-rule bg-mist px-5 py-5"
    >
      <h3 id={`${idPrefix}-heading`} className="text-[1.25rem] font-semibold text-ink">
        {labels.heading}
      </h3>
      <p className="rr-prose mt-1 text-base text-muted">{labels.intro}</p>

      <form
        className="mt-4 flex flex-wrap items-end gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          onSubmit({
            count,
            maxPriceMinor: maxPrice ? Number.parseInt(maxPrice, 10) : undefined,
            standCode: standCode ? (standCode as StandCode) : undefined,
            wheelchair: wheelchair || undefined,
          });
        }}
      >
        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor={`${idPrefix}-party`} className="text-base font-medium text-ink">
            {labels.partyLabel}
          </label>
          <select
            id={`${idPrefix}-party`}
            value={count}
            onChange={(ev) => setCount(Number.parseInt(ev.target.value, 10))}
            className="min-h-[44px] w-full max-w-full rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
          >
            {partyOptions.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor={`${idPrefix}-budget`} className="text-base font-medium text-ink">
            {labels.budgetLabel}
          </label>
          <select
            id={`${idPrefix}-budget`}
            value={maxPrice}
            onChange={(ev) => setMaxPrice(ev.target.value)}
            className="min-h-[44px] w-full max-w-full rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
          >
            <option value="">{labels.budgetAny}</option>
            {priceOptions.map((minor) => (
              <option key={minor} value={String(minor)}>
                {formatMoneyMinor(minor, currency, locale)}
              </option>
            ))}
            {currency === 'USD' && !priceOptions.includes(10000) ? (
              <option value="10000">{formatMoneyMinor(10000, 'USD', locale)}</option>
            ) : null}
          </select>
        </div>

        <div className="flex min-w-0 max-w-full flex-col gap-1">
          <label htmlFor={`${idPrefix}-stand`} className="text-base font-medium text-ink">
            {labels.standLabel}
          </label>
          <select
            id={`${idPrefix}-stand`}
            value={standCode}
            onChange={(ev) => setStandCode(ev.target.value)}
            className="min-h-[44px] w-full max-w-full rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
          >
            <option value="">{labels.standAny}</option>
            {reservedStands.map((s) => (
              <option key={s.code} value={s.code}>{s.name}</option>
            ))}
          </select>
        </div>

        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-base text-ink">
          <input
            type="checkbox"
            checked={wheelchair}
            onChange={(ev) => setWheelchair(ev.target.checked)}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span>{labels.wheelchairLabel}</span>
        </label>

        <SubmitButton
          variant="quiet"
          pending={submitting}
          pendingLabel={labels.findingAction}
          className="text-base"
        >
          {labels.action}
        </SubmitButton>
      </form>

      <div
        role="alert"
        className={message?.kind === 'error' ? 'mt-4 border-l-4 border-finish bg-surface px-4 py-3 text-finish' : 'sr-only'}
      >
        {message?.kind === 'error' ? (
          <>
            <p className="font-semibold">{message.text}</p>
            {message.suggestion ? (
              <p className="mt-1 text-base text-ink">{message.suggestion}</p>
            ) : null}
          </>
        ) : null}
      </div>
      <div
        role="status"
        className={message?.kind === 'success' ? 'mt-4 border-l-4 border-ink bg-surface px-4 py-3 text-ink' : 'sr-only'}
      >
        {message?.kind === 'success' ? (
          <>
            <p className="font-semibold">{message.text}</p>
            {message.suggestion ? (
              <p className="mt-1 text-base text-ink">{message.suggestion}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
