'use client';

import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { Link } from '@/i18n/navigation';
import { PendingButton } from '@/ui/submit-button';
import { seatKey } from './geometry';
import { formatLabel, type FullSeatMessages } from './labels';
import { RollingMoney } from './rolling-money';
import type { CurrencyCode, SeatItem, SeatLocale } from './types';

export interface SeatSummaryPanelProps {
  selectedSeats: readonly SeatItem[];
  priceMinor: number;
  currency: CurrencyCode;
  maxSeats: number;
  holdMinutes?: number;
  locale: SeatLocale;
  labels: FullSeatMessages['booking'];
  submitting: boolean;
  errorMessage: string | null;
  statusMessage: string | null;
  viewerState: 'guest' | 'unverified' | 'verified';
  verifyHref: string;
  onRemoveSeat: (seat: SeatItem) => void;
  onHold: () => void;
  checkoutHref?: string | null;
  checkoutLabel?: string;
}

export function SeatSummaryPanel({
  selectedSeats,
  priceMinor,
  currency,
  maxSeats,
  holdMinutes = DEFAULT_BOOKING_LIMITS.holdMinutes,
  locale,
  labels,
  submitting,
  errorMessage,
  statusMessage,
  viewerState,
  verifyHref,
  onRemoveSeat,
  onHold,
  checkoutHref = null,
  checkoutLabel,
}: SeatSummaryPanelProps) {
  const hasCompanion = selectedSeats.some((s) => s.type === 'companion');
  const totalMinor = selectedSeats.length * priceMinor;

  return (
    <div
      className="border-t-2 border-ink bg-surface p-5"
      data-testid="seat-summary-panel"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[1.2rem] font-semibold text-ink">{labels.summaryHeading}</h3>
        <span className="text-base text-muted tabular-nums">
          {formatLabel(labels.selectedCount, { count: selectedSeats.length, max: maxSeats })}
        </span>
      </div>

      {selectedSeats.length === 0 ? (
        <p className="mt-3 text-base text-muted">
          {formatLabel(labels.emptySelection, { minutes: holdMinutes })}
        </p>
      ) : (
        <ul className="mt-3 flex list-none flex-wrap gap-2 p-0">
          {selectedSeats.map((seat) => {
            const code = seatKey(seat.row, seat.number);
            return (
              <li key={seat.id}>
                <button
                  type="button"
                  aria-label={formatLabel(labels.removeSeat, { seat: code })}
                  onClick={() => onRemoveSeat(seat)}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[6px] border border-ink bg-mist px-3 text-base font-semibold text-ink hover:bg-paper"
                >
                  <span>{code}</span>
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {hasCompanion ? (
        <p className="mt-3 text-base text-muted">{labels.companionHint}</p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-rule pt-4">
        <span className="text-base text-muted">{labels.totalLabel}</span>
        <RollingMoney
          valueMinor={totalMinor}
          currency={currency}
          locale={locale}
          className="text-[1.4rem] font-semibold text-ink"
        />
      </div>

      {checkoutHref && checkoutLabel ? (
        <Link
          href={checkoutHref}
          prefetch={false}
          data-testid="booking-checkout-link"
          className="mt-4 inline-flex min-h-[44px] w-full items-center justify-center rounded-[6px] bg-ink px-5 text-base font-semibold text-paper no-underline hover:bg-turf"
        >
          {checkoutLabel}
        </Link>
      ) : (
        <PendingButton
          variant="unstyled"
          disabled={selectedSeats.length === 0}
          pending={submitting}
          pendingLabel={labels.holdingAction}
          onClick={onHold}
          className="mt-4 inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-[6px] bg-ink px-5 text-base font-semibold text-paper hover:bg-turf disabled:cursor-not-allowed disabled:border disabled:border-field disabled:bg-mist disabled:text-muted aria-disabled:cursor-wait aria-disabled:border aria-disabled:border-dashed aria-disabled:border-field aria-disabled:bg-mist aria-disabled:text-ink aria-disabled:hover:bg-mist"
        >
          {labels.holdAction}
        </PendingButton>
      )}

      {viewerState === 'guest' ? (
        <p className="mt-3 text-base text-muted">{labels.signInNotice}</p>
      ) : null}
      {viewerState === 'unverified' ? (
        <p className="mt-3 text-base text-finish">
          {labels.verifyNotice}{' '}
          <a href={verifyHref} className="font-semibold underline">{labels.verifyLink}</a>
        </p>
      ) : null}

      <div
        role="alert"
        className={errorMessage ? 'mt-4 border-l-4 border-finish bg-mist px-4 py-3 font-semibold text-finish' : 'sr-only'}
      >
        {errorMessage ?? ''}
      </div>
      <div
        role="status"
        aria-live="polite"
        className={statusMessage ? 'mt-4 border-l-4 border-ink bg-mist px-4 py-3 font-medium text-ink' : 'sr-only'}
      >
        {statusMessage ?? ''}
      </div>
    </div>
  );
}
