'use client';

import { useActionState, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { INITIAL_EXTEND_HOLD_STATE } from '@/app/[locale]/checkout/[code]/action-types';
import { extendHoldAction } from '@/app/[locale]/checkout/[code]/actions';
import type { Locale } from '@/i18n/routing';
import { viewerTimeZone } from '@/lib/dates';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';
import { Button } from '@/ui/button';
import {
  anchorRenderedDeadline,
  computeRemainingSeconds,
  createClockAnchor,
  isUrgentCountdown,
} from '@/ui/seats/countdown-clock';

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
  onExpiredChange: (expired: boolean) => void;
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDeadlineTime(iso: string, timezone: string, locale: Locale) {
  const date = new Date(iso);
  const clock = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : locale === 'ja' ? 'ja-JP' : 'vi-VN', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return { clock, withZone: `${clock} ${formatReadableTimeZoneAbbr(date, timezone, locale)}` };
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
  onExpiredChange,
}: HoldCountdownProps) {
  const t = useTranslations('checkout');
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
    const tick = () => {
      setRemainingSeconds(computeRemainingSeconds(anchor, performance.now(), Date.now()));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAtIso, renderedAtIso]);

  const isExpired = remainingSeconds <= 0;
  useEffect(() => onExpiredChange(isExpired), [isExpired, onExpiredChange]);

  const isUrgent = isUrgentCountdown(remainingSeconds);
  const remainingExtensions = Math.max(0, maxExtensions - extensionsUsed);
  const atVenue = formatDeadlineTime(expiresAtIso, timezone, locale);
  const atHome = formatDeadlineTime(expiresAtIso, viewerTimeZone(locale), locale);

  return (
    <div
      className={`rounded-[6px] border p-4 ${
        isExpired || isUrgent
          ? 'border-2 border-finish bg-surface'
          : 'border-ink bg-surface'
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
        {t('holdUntil', { time: atVenue.withZone })}
        {atHome.clock === atVenue.clock ? null : ` · ${t('viewerTimeLabel', { time: atHome.withZone })}`}
      </p>

      <div role="status">
        {isUrgent ? (
          <p className="mt-2 text-sm font-medium text-finish">{t('holdExpiringSoon')}</p>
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

      {isExpired ? null : (
        <div className="mt-3">
          {remainingExtensions > 0 ? (
            <form action={extAction} className="space-y-1.5">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="orderId" value={String(orderId)} />
              <input type="hidden" name="orderCode" value={orderCode} />
              <Button
                type="submit"
                variant="quiet"
                disabled={extPending}
                className="w-full"
              >
                {extPending ? t('extendHoldPending') : t('extendHoldMinutes', { minutes: holdMinutes })}
              </Button>
              <p className="text-sm text-muted">
                {t('extendHoldRemaining', { count: remainingExtensions })}
              </p>
            </form>
          ) : (
            <p className="text-sm text-muted">{t('extendHoldMax')}</p>
          )}
        </div>
      )}
    </div>
  );
}
