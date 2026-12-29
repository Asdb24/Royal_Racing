'use client';

import { useRef, useState } from 'react';
import { extendHoldFormAction, releaseHoldFormAction } from '@/app/[locale]/race-days/[slug]/hold-form-actions';
import { Link, usePathname } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import { CountdownRail } from './countdown-rail';
import { formatMoneyMinor } from './format-money';
import { seatKey } from './geometry';
import { HoldActionForm } from './hold-action-form';
import styles from './hold-bar.module.css';
import { formatLabel, getSeatLabels } from './labels';
import { isHoldBarHiddenPath } from './hold-bar-path';
import type { CurrencyCode, SeatLocale, StandCode } from './types';
import { offerHold, publishHold } from './hold-store';
import { holdKey, holdReading, secondsLeftOnHold, useNewestHold } from './use-hold';
import { useHoldBarOffset, useHoldPoll, type CheckActiveHold } from './use-hold-bar-sync';

export interface HoldBarOrder {
  orderId: number;
  code: string;
  expiresAt: string;
  totalMinor: number;
  currency: CurrencyCode;
  raceDaySlug: string;
  extensionsLeft: number;
  holdDurationSeconds: number;
  items: { seatId: number; standCode: StandCode; row: string; number: number; priceMinor: number }[];
}

export interface HoldBarProps {
  initialOrder: HoldBarOrder | null;
  initialServerTime: string | null;
  locale: SeatLocale;
  onExtendHold?: (input: { orderId: number }) => Promise<
    | { ok: true; order: HoldBarOrder; serverTime: string }
    | { ok: false; error: string }
  >;
  onReleaseHold?: (input: { orderId: number }) => Promise<
    | { ok: true; serverTime: string }
    | { ok: false; error: string }
  >;
  onCheckActiveHold?: CheckActiveHold;
}

function isHiddenRoute(pathname: string): boolean {
  return isHoldBarHiddenPath(pathname);
}

function summarizeHoldItems(items: HoldBarOrder['items'], locale: SeatLocale): string {
  const labels = getSeatLabels(locale).holdBar;
  if (items.length === 0) return '';
  if (items.every((it) => it.standCode === 'standing')) {
    return formatLabel(labels.summaryStanding, { count: items.length });
  }
  const seatText = items.map((it) => seatKey(it.row, it.number)).join(', ');
  return formatLabel(labels.summarySeats, { count: items.length, seats: seatText });
}

export function HoldBar({ initialOrder, initialServerTime, locale, onExtendHold, onReleaseHold, onCheckActiveHold }: HoldBarProps) {
  const pathname = usePathname();
  const labels = getSeatLabels(locale);
  const barRef = useRef<HTMLElement | null>(null);
  const { order, serverTime } = useNewestHold(initialOrder, initialServerTime);
  const [ended, setEnded] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const [busy, setBusy] = useState<'extend' | 'release' | null>(null);

  const key = order ? holdKey(order) : '';
  const reading = holdReading({ order, serverTime });
  const expired = order !== null && ended === reading;
  const errorMsg = error?.key === key ? error.text : null;
  const hidden = isHiddenRoute(pathname);
  const visible = order !== null && !hidden;
  // Checkout and payment pages are drawn without the hold, so the first page after them has to ask.
  const unknown = !order && !serverTime && !hidden;

  useHoldBarOffset(visible, barRef);
  useHoldPoll({
    active: visible || unknown,
    orderId: order?.orderId ?? null,
    onRanOut: () => setEnded(reading),
    onCheckActiveHold,
  });

  if (!order || hidden) return null;

  const showError = (text: string) => setError({ key, text });

  async function handleExtend() {
    if (!order || !onExtendHold || busy) return;
    setBusy('extend'); setError(null);
    try {
      const res = await onExtendHold({ orderId: order.orderId });
      if (res.ok) publishHold({ order: res.order, serverTime: res.serverTime });
      else if (res.error === 'EXPIRED') { setEnded(reading); showError(labels.holdBar.extendErrorExpired); }
      else if (res.error === 'NO_EXTENSIONS_LEFT') showError(labels.holdBar.extendErrorLimit);
      else showError(labels.holdBar.extendErrorGeneric);
    } catch { showError(labels.holdBar.extendErrorGeneric); }
    finally { setBusy(null); }
  }

  async function handleRelease() {
    if (!order || !onReleaseHold || busy) return;
    setBusy('release'); setError(null);
    try {
      const res = await onReleaseHold({ orderId: order.orderId });
      if (res.ok) publishHold({ order: null, serverTime: res.serverTime });
      else showError(labels.holdBar.releaseErrorGeneric);
    } catch { showError(labels.holdBar.releaseErrorGeneric); }
    finally { setBusy(null); }
  }

  const holdMinutes = Math.max(1, Math.round(order.holdDurationSeconds / 60));
  const formProps = { orderId: order.orderId, locale, returnTo: localizedPath(locale, pathname), disabled: busy !== null };
  const extLabel = order.extensionsLeft > 0
    ? formatLabel(labels.holdBar.extensionsRemaining, { count: order.extensionsLeft })
    : labels.holdBar.noExtensionsLeft;

  return (
    <aside ref={barRef} data-testid="hold-bar" data-order-code={order.code} data-expired={expired ? 'true' : 'false'} aria-label={labels.holdBar.regionAria} className={styles.holdBar}>
      <div className={styles.holdBarInner}>
        <CountdownRail
          expiresAt={expired ? new Date(0) : order.expiresAt}
          serverTime={serverTime || order.expiresAt}
          totalDurationSeconds={order.holdDurationSeconds}
          extensionsLeft={expired ? 0 : order.extensionsLeft}
          hideExtendButton
          onExpire={() => setEnded(reading)}
          labels={labels.countdown}
        />
        <div className={styles.holdBarInfo}>
          <p className={styles.holdBarSummary}>{summarizeHoldItems(order.items, locale)}</p>
          <p className={styles.holdBarMeta}>{formatMoneyMinor(order.totalMinor, order.currency, locale)} · {order.code} · {extLabel}</p>
          {errorMsg ? <p role="alert" className={styles.holdBarError}>{errorMsg}</p> : null}
        </div>
        <div className={styles.holdBarActions}>
          {onExtendHold && !expired && order.extensionsLeft > 0 ? (
            <HoldActionForm
              {...formProps} action={extendHoldFormAction} running={busy === 'extend'} onRun={handleExtend}
              label={busy === 'extend' ? labels.holdBar.extendingAction : formatLabel(labels.holdBar.extendActionMinutes, { minutes: holdMinutes })}
            />
          ) : null}
          {expired ? (
            <Link href={order.raceDaySlug ? `/race-days/${order.raceDaySlug}` : '/season'} className={styles.holdBarCheckout} onClick={() => offerHold({ order: null, serverTime })}>
              {labels.holdBar.chooseAgainLink}
            </Link>
          ) : (
            <Link
              href={`/checkout/${order.code}`}
              prefetch={false}
              className={styles.holdBarCheckout}
              onClick={(ev) => {
                if (secondsLeftOnHold(order, serverTime) <= 0) { ev.preventDefault(); setEnded(reading); showError(labels.holdBar.expiredStatus); }
              }}
            >
              {labels.holdBar.checkoutAction}
            </Link>
          )}
          {onReleaseHold && !expired ? (
            <HoldActionForm
              {...formProps} action={releaseHoldFormAction} running={busy === 'release'} onRun={handleRelease}
              label={busy === 'release' ? labels.holdBar.releasingAction : labels.holdBar.releaseAction}
            />
          ) : null}
        </div>
      </div>
    </aside>
  );
}
