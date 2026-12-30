'use client';

import { useId, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { PendingButton } from '@/ui/submit-button';
import { formatLabel, type FullSeatMessages } from './labels';
import { RollingMoney } from './rolling-money';
import type { CurrencyCode, SeatLocale } from './types';

export interface StandingPickerProps {
  standName: string;
  priceMinor: number;
  currency: CurrencyCode;
  freeCount: number;
  maxTickets: number;
  locale: SeatLocale;
  labels: FullSeatMessages['booking'];
  submitting: boolean;
  errorMessage: string | null;
  statusMessage: string | null;
  viewerState: 'guest' | 'unverified' | 'verified';
  verifyHref: string;
  onHold: (count: number) => void;
  count?: number;
  onCountChange?: (count: number) => void;
  checkoutHref?: string | null;
  checkoutLabel?: string;
  waitlistSlot?: React.ReactNode;
}

export function StandingPicker({
  standName,
  priceMinor,
  currency,
  freeCount,
  maxTickets,
  locale,
  labels,
  submitting,
  errorMessage,
  statusMessage,
  viewerState,
  verifyHref,
  onHold,
  count: controlledCount,
  onCountChange,
  checkoutHref = null,
  checkoutLabel,
  waitlistSlot = null,
}: StandingPickerProps) {
  const selectId = useId();
  const maxAllowed = Math.max(0, Math.min(maxTickets, freeCount));
  const [localCount, setLocalCount] = useState(1);
  const count = controlledCount ?? localCount;
  const setCount = onCountChange ?? setLocalCount;
  const effectiveCount = Math.min(count, Math.max(1, maxAllowed));

  const formatOption = (n: number) => formatLabel(labels.standingOption, { count: n });

  return (
    <div className="border-t border-rule pt-6" data-testid="standing-picker">
      <h3 className="text-[1.25rem] font-semibold text-ink">{standName}</h3>
      <p className="mt-1 text-base text-muted">{labels.standingHint}</p>

      {waitlistSlot ? (
        <div className="mt-5">{waitlistSlot}</div>
      ) : maxAllowed === 0 ? (
        <p className="mt-4 border-l-4 border-finish bg-surface px-4 py-3 font-semibold text-finish">
          {labels.standingSoldOut}
        </p>
      ) : (
        <div className="mt-5 flex flex-wrap items-end gap-5">
          <div className="flex flex-col gap-1">
            <label htmlFor={selectId} className="text-base font-medium text-ink">
              {labels.standingCountLabel}
            </label>
            <select
              id={selectId}
              value={effectiveCount}
              onChange={(ev) => setCount(Number.parseInt(ev.target.value, 10))}
              className="min-h-[44px] min-w-[140px] rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
            >
              {Array.from({ length: maxAllowed }, (_, idx) => idx + 1).map((n) => (
                <option key={n} value={n}>{formatOption(n)}</option>
              ))}
            </select>
          </div>

          <div>
            <p className="text-base text-muted">{labels.totalLabel}</p>
            <p className="text-[1.35rem] font-semibold text-ink">
              <RollingMoney
                valueMinor={effectiveCount * priceMinor}
                currency={currency}
                locale={locale}
              />
            </p>
          </div>

          {checkoutHref && checkoutLabel ? (
            <Link
              href={checkoutHref}
              prefetch={false}
              data-testid="booking-checkout-link"
              className="inline-flex min-h-[44px] items-center justify-center rounded-[6px] bg-ink px-6 text-base font-semibold text-paper no-underline hover:bg-turf"
            >
              {checkoutLabel}
            </Link>
          ) : (
            <PendingButton
              variant="unstyled"
              pending={submitting}
              pendingLabel={labels.holdingAction}
              onClick={() => {
                setCount(effectiveCount);
                onHold(effectiveCount);
              }}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[6px] bg-ink px-6 text-base font-semibold text-paper hover:bg-turf aria-disabled:cursor-wait aria-disabled:border aria-disabled:border-dashed aria-disabled:border-field aria-disabled:bg-mist aria-disabled:text-ink aria-disabled:hover:bg-mist"
            >
              {labels.standingHoldAction}
            </PendingButton>
          )}
        </div>
      )}

      {!waitlistSlot && viewerState === 'guest' ? (
        <p className="mt-3 text-base text-muted">{labels.signInNotice}</p>
      ) : null}
      {!waitlistSlot && viewerState === 'unverified' ? (
        <p className="mt-3 text-base text-finish">
          {labels.verifyNotice}{' '}
          <a href={verifyHref} className="font-semibold underline">{labels.verifyLink}</a>
        </p>
      ) : null}
      <div role="alert">
        {errorMessage ? (
          <p className="mt-4 border-l-4 border-finish bg-surface px-4 py-3 font-semibold text-finish">{errorMessage}</p>
        ) : null}
      </div>
      <div role="status">
        {statusMessage ? (
          <p className="mt-4 border-l-4 border-ink bg-mist px-4 py-3 font-medium text-ink">{statusMessage}</p>
        ) : null}
      </div>
    </div>
  );
}
