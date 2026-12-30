'use client';

import { useActionState, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_EXTEND_HOLD_STATE } from '@/app/[locale]/checkout/[code]/action-types';
import { extendHoldAction } from '@/app/[locale]/checkout/[code]/actions';
import type { Locale } from '@/i18n/routing';
import { formatVenueAndViewerClock } from '@/lib/timezone-display';
import { browserCountdownHost, startCountdownTicker } from '@/ui/countdown-ticker';
import {
  anchorRenderedDeadline,
  computeRemainingSeconds,
  createClockAnchor,
  isUrgentCountdown,
} from '@/ui/seats/countdown-clock';
import { guardFormSubmit, SubmitButton } from '@/ui/submit-button';

export interface HoldCountdownProps {
  orderId: number;
  orderCode: string;
  locale: Locale;
  expiresAtIso: string;
  renderedAtIso: string;
  extensionsUsed: number;
  maxExtensions: number;
  holdMinutes: number;
  timezone: string;
  isResale?: boolean;
  onExpiredChange: (expired: boolean) => void;
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatHoldDeadline(
  iso: string,
  timezone: string,
  locale: Locale,
): { venueTime: string; viewerTime: string | null } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { venueTime: '', viewerTime: null };
  }
  return formatVenueAndViewerClock(date, timezone, locale);
}

export function HoldCountdown({
  orderId,
  orderCode,
  locale,
  expiresAtIso,
  renderedAtIso,
  extensionsUsed,
  maxExtensions,
  holdMinutes,
  timezone,
  isResale = false,
  onExpiredChange,
}: HoldCountdownProps) {
  const t = useTranslations('checkout');
  const tResaleCheckout = useTranslations('resale.market.checkout');
  const [extState, extAction, extPending] = useActionState(
    extendHoldAction,
    INITIAL_EXTEND_HOLD_STATE,
  );
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    computeRemainingSeconds(createClockAnchor(expiresAtIso, renderedAtIso, 0, 0), 0, 0),
  );

  // The visitor's clock can be wrong, so only the time that has passed is read from it.
  useEffect(() => {
    const anchor = anchorRenderedDeadline(
      expiresAtIso,
      renderedAtIso,
      performance.now(),
      Date.now(),
    );
    return startCountdownTicker(
      () => computeRemainingSeconds(anchor, performance.now(), Date.now()),
      (secs) => setRemainingSeconds((prev) => (prev === secs ? prev : secs)),
      browserCountdownHost(),
    );
  }, [expiresAtIso, renderedAtIso]);

  const isExpired = remainingSeconds <= 0;
  useEffect(() => onExpiredChange(isExpired), [isExpired, onExpiredChange]);

  const isUrgent = isUrgentCountdown(remainingSeconds);
  const remainingExtensions = Math.max(0, maxExtensions - extensionsUsed);
  const deadline = formatHoldDeadline(expiresAtIso, timezone, locale);

  return (
    <div
      className={`rounded-[6px] border-2 bg-surface p-4 ${
        isExpired || isUrgent ? 'border-finish' : 'border-ink'
      }`}
    >
      <p className="text-sm font-medium text-muted">{t('holdHeading')}</p>
      <p
        aria-live="off"
        className={`mt-1 text-[2rem] font-semibold leading-tight tabular-nums ${
          isExpired || isUrgent ? 'text-finish' : 'text-ink'
        }`}
      >
        {isExpired ? t('holdExpired') : formatClock(remainingSeconds)}
      </p>
      <p className="mt-1 text-sm text-muted">
        {t('holdUntil', { time: deadline.venueTime })}
        {deadline.viewerTime
          ? ` · ${t('viewerTimeLabel', { time: deadline.viewerTime })}`
          : null}
      </p>

      {isExpired ? null : (
        <div className="mt-3">
          {remainingExtensions > 0 ? (
            <form action={extAction} onSubmit={guardFormSubmit(extPending)} className="space-y-1.5">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="orderId" value={String(orderId)} />
              <input type="hidden" name="orderCode" value={orderCode} />
              <SubmitButton
                variant="quiet"
                pending={extPending}
                pendingLabel={t('extendHoldPending')}
                className="w-full"
              >
                {t('extendHoldMinutes', { minutes: holdMinutes })}
              </SubmitButton>
              <p className="text-sm text-muted">
                {t('extendHoldRemaining', { count: remainingExtensions })}
              </p>
            </form>
          ) : (
            <p className="text-sm text-muted">
              {isResale ? tResaleCheckout('noExtendHoldNote') : t('extendHoldMax')}
            </p>
          )}
        </div>
      )}

      <div role="status" className="min-h-[1.5rem]">
        {isUrgent ? (
          <p className="mt-2 text-sm font-medium text-finish">
            {isResale ? tResaleCheckout('holdExpiringSoonNoExtend') : t('holdExpiringSoon')}
          </p>
        ) : null}
        {extState.message && extState.status !== 'error' ? (
          <p className="mt-2 text-sm font-medium text-ink">{extState.message}</p>
        ) : null}
      </div>
      <div role="alert">
        {extState.message && extState.status === 'error' ? (
          <p className="mt-2 text-sm font-medium text-finish">{extState.message}</p>
        ) : null}
      </div>
    </div>
  );
}
