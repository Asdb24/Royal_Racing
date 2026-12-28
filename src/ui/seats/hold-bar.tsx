'use client';

import { useEffect, useRef, useState } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import { computeRemainingSeconds, createClockAnchor, type ClockAnchor } from './countdown-clock';
import { CountdownRail } from './countdown-rail';
import { formatMoneyMinor } from './format-money';
import { seatKey } from './geometry';
import styles from './hold-bar.module.css';
import { formatLabel, getSeatLabels } from './labels';
import { isHoldBarHiddenPath } from './hold-bar-path';
import type { CurrencyCode, SeatLocale, StandCode } from './types';
import { broadcastHoldChange, useHoldBarOffset, useHoldBarSync } from './use-hold-bar-sync';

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
  onCheckActiveHold?: () => Promise<
    | { active: true; order: HoldBarOrder; serverTime: string }
    | { active: false; serverTime: string }
  >;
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
  const anchorRef = useRef<ClockAnchor | null>(null);
  const [order, setOrder] = useState<HoldBarOrder | null>(initialOrder);
  const [serverTime, setServerTime] = useState<string>(initialServerTime ?? '');
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState<'extend' | 'release' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hidden = isHiddenRoute(pathname);
  const visible = Boolean(order) && !hidden;
  const serverSyncKey = `${initialOrder?.orderId ?? ''}|${initialOrder?.expiresAt ?? ''}|${initialServerTime ?? ''}`;
  const [prevServerSyncKey, setPrevServerSyncKey] = useState(serverSyncKey);
  if (serverSyncKey !== prevServerSyncKey) {
    setPrevServerSyncKey(serverSyncKey);
    setOrder(initialOrder);
    setServerTime(initialServerTime ?? '');
    setExpired(false);
    setErrorMsg(null);
  }

  useEffect(() => {
    if (!order) {
      anchorRef.current = null;
      return;
    }
    anchorRef.current = createClockAnchor(
      order.expiresAt,
      serverTime || order.expiresAt,
      performance.now(),
      Date.now(),
    );
  }, [order, serverTime]);

  const applyUpdate = (nextOrder: HoldBarOrder | null, nextTime: string) => {
    setOrder(nextOrder); setServerTime(nextTime); setExpired(false); setErrorMsg(null);
  };

  useHoldBarOffset(visible, barRef);
  useHoldBarSync({
    active: visible,
    renderedAt: initialServerTime ?? '',
    onUpdate: applyUpdate,
    onExpire: (nextTime) => { setExpired(true); setServerTime(nextTime); },
    onCheckActiveHold,
  });

  if (!order || hidden) return null;

  const isLiveExpired = () => {
    const anchor =
      anchorRef.current ??
      createClockAnchor(order.expiresAt, serverTime || Date.now(), performance.now(), Date.now());
    return computeRemainingSeconds(anchor, performance.now(), Date.now()) <= 0;
  };

  async function handleExtend() {
    if (!order || !onExtendHold || busy) return;
    setBusy('extend'); setErrorMsg(null);
    try {
      const res = await onExtendHold({ orderId: order.orderId });
      if (res.ok) { applyUpdate(res.order, res.serverTime); broadcastHoldChange(res.order, res.serverTime); }
      else if (res.error === 'EXPIRED') { setExpired(true); setErrorMsg(labels.holdBar.extendErrorExpired); }
      else if (res.error === 'NO_EXTENSIONS_LEFT') setErrorMsg(labels.holdBar.extendErrorLimit);
      else setErrorMsg(labels.holdBar.extendErrorGeneric);
    } catch { setErrorMsg(labels.holdBar.extendErrorGeneric); }
    finally { setBusy(null); }
  }

  async function handleRelease() {
    if (!order || !onReleaseHold || busy) return;
    setBusy('release'); setErrorMsg(null);
    try {
      const res = await onReleaseHold({ orderId: order.orderId });
      if (res.ok) { applyUpdate(null, res.serverTime); broadcastHoldChange(null, res.serverTime); }
      else setErrorMsg(labels.holdBar.releaseErrorGeneric);
    } catch { setErrorMsg(labels.holdBar.releaseErrorGeneric); }
    finally { setBusy(null); }
  }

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
          onExpire={() => setExpired(true)}
          labels={{ ...labels.countdown, extendAction: labels.holdBar.extendAction }}
        />
        <div className={styles.holdBarInfo}>
          <p className={styles.holdBarSummary}>{summarizeHoldItems(order.items, locale)}</p>
          <p className={styles.holdBarMeta}>{formatMoneyMinor(order.totalMinor, order.currency, locale)} · {order.code} · {extLabel}</p>
          {errorMsg ? <p role="alert" className={styles.holdBarError}>{errorMsg}</p> : null}
        </div>
        <div className={styles.holdBarActions}>
          {onExtendHold && !expired && order.extensionsLeft > 0 ? (
            <button type="button" disabled={busy !== null} aria-busy={busy === 'extend' ? 'true' : undefined} className={styles.holdBarSecondary} onClick={handleExtend}>
              {busy === 'extend' ? labels.holdBar.extendingAction : labels.holdBar.extendAction}
            </button>
          ) : null}
          {expired ? (
            <Link href={order.raceDaySlug ? `/race-days/${order.raceDaySlug}` : '/season'} className={styles.holdBarCheckout} onClick={() => setOrder(null)}>
              {labels.holdBar.chooseAgainLink}
            </Link>
          ) : (
            <Link
              href={`/checkout/${order.code}`}
              prefetch={false}
              className={styles.holdBarCheckout}
              onClick={(ev) => {
                if (expired || isLiveExpired()) { ev.preventDefault(); setExpired(true); setErrorMsg(labels.holdBar.expiredStatus); }
              }}
            >
              {labels.holdBar.checkoutAction}
            </Link>
          )}
          {onReleaseHold && !expired ? (
            <button type="button" disabled={busy !== null} aria-busy={busy === 'release' ? 'true' : undefined} className={styles.holdBarSecondary} onClick={handleRelease}>
              {busy === 'release' ? labels.holdBar.releasingAction : labels.holdBar.releaseAction}
            </button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
