'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { seatKey } from './geometry';
import type { HoldBarOrder } from './hold-bar';
import { mapHoldErrorText } from './hold-error-text';
import { publishHold } from './hold-store';
import { formatLabel, type FullSeatMessages } from './labels';
import { launchSeatFlight } from './seat-flight';
import type { SeatItem, SeatLocale, StandCode } from './types';
import { saveStoredSeatDraft } from './use-seat-draft';

export type HoldActionResponse =
  | { ok: true; order: HoldBarOrder; serverTime: string }
  | {
      ok: false;
      error:
        | { code: 'SEATS_TAKEN'; seatIds: number[] }
        | { code: 'LIMIT_EXCEEDED'; limit: number; have: number }
        | { code: string };
    };

export interface BestSeatMsg {
  kind: 'error' | 'success';
  text: string;
  suggestion?: string;
}

interface HandlerOpts {
  raceDayId: number;
  slug: string;
  locale: SeatLocale;
  selectedStand: StandCode;
  activeStandId: number | undefined;
  selectedIds: readonly number[];
  displaySeats: readonly SeatItem[];
  viewerState: 'guest' | 'unverified' | 'verified';
  signInBasePath: string;
  labels: FullSeatMessages;
  standNameOf: (code: StandCode) => string;
  onHoldSeats: (input: { raceDayId: number; seatIds: number[]; locale: SeatLocale }) => Promise<HoldActionResponse>;
  onHoldGeneral: (input: { raceDayId: number; standId: number; count: number; locale: SeatLocale }) => Promise<HoldActionResponse>;
  onHoldBestSeats: (input: { raceDayId: number; count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean; locale: SeatLocale }) => Promise<HoldActionResponse>;
  refreshStand: (code: StandCode) => Promise<unknown>;
  setSelectedIds: React.Dispatch<React.SetStateAction<number[]>>;
  setSelectedStand: (code: StandCode) => void;
  setErrorMsg: (msg: string | null) => void;
  setStatusMsg: (msg: string | null) => void;
}

function holdSuccessText(order: HoldBarOrder, labels: HandlerOpts['labels']): string {
  const minutes = Math.max(1, Math.round(order.holdDurationSeconds / 60));
  return formatLabel(labels.booking.holdSuccessMinutes, { count: order.items.length, minutes });
}

async function runReservedHold(opts: HandlerOpts, onUnauth: (ids: readonly number[]) => void): Promise<void> {
  opts.setErrorMsg(null);
  opts.setStatusMsg(null);
  const res = await opts.onHoldSeats({
    raceDayId: opts.raceDayId,
    seatIds: [...opts.selectedIds],
    locale: opts.locale,
  });
  if (res.ok) {
    publishHold({ order: res.order, serverTime: res.serverTime });
    launchSeatFlight(res.order.items.map((it) => seatKey(it.row, it.number)));
    opts.setStatusMsg(holdSuccessText(res.order, opts.labels));
    void opts.refreshStand(opts.selectedStand);
  } else if (res.error.code === 'UNAUTHENTICATED') {
    onUnauth(opts.selectedIds);
  } else if (res.error.code === 'SEATS_TAKEN') {
    const takenSet = new Set((res.error as { seatIds?: number[] }).seatIds ?? []);
    opts.setErrorMsg(mapHoldErrorText(res.error as { code: string; seatIds?: number[] }, opts.displaySeats, opts.labels));
    opts.setSelectedIds((prev) => prev.filter((id) => !takenSet.has(id)));
    void opts.refreshStand(opts.selectedStand);
  } else {
    opts.setErrorMsg(mapHoldErrorText(res.error, opts.displaySeats, opts.labels));
  }
}

async function runBestSeatsHold(
  opts: HandlerOpts,
  input: { count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean },
  onUnauth: (ids: readonly number[]) => void,
): Promise<BestSeatMsg | null> {
  const res = await opts.onHoldBestSeats({ raceDayId: opts.raceDayId, ...input, locale: opts.locale });
  if (res.ok) {
    publishHold({ order: res.order, serverTime: res.serverTime });
    launchSeatFlight(res.order.items.map((it) => seatKey(it.row, it.number)));
    const target = res.order.items[0]?.standCode;
    const seatNames = res.order.items.map((it) => seatKey(it.row, it.number)).join(', ');
    const names = target ? `${opts.standNameOf(target)} ${seatNames}` : seatNames;
    if (target) {
      opts.setSelectedStand(target);
      opts.setSelectedIds(res.order.items.map((it) => it.seatId));
      void opts.refreshStand(target);
    }
    return { kind: 'success', text: formatLabel(opts.labels.bestSeats.success, { seats: names }) };
  }
  if (res.error.code === 'UNAUTHENTICATED') { onUnauth([]); return null; }
  if (res.error.code === 'NO_CONTIGUOUS_SEATS') {
    return {
      kind: 'error',
      text: formatLabel(opts.labels.bestSeats.noContiguous, { count: input.count }),
      suggestion: opts.labels.bestSeats.suggestion,
    };
  }
  return { kind: 'error', text: mapHoldErrorText(res.error, opts.displaySeats, opts.labels) };
}

export function useHoldHandlers(opts: HandlerOpts) {
  const router = useRouter();
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [bestSubmitting, setBestSubmitting] = useState(false);
  const [bestMsg, setBestMsg] = useState<BestSeatMsg | null>(null);

  const redirectToSignIn = useCallback((seatList: readonly number[]) => {
    saveStoredSeatDraft(opts.slug, opts.selectedStand, seatList);
    const qs = new URLSearchParams({ stand: opts.selectedStand });
    if (seatList.length > 0) qs.set('seats', seatList.join(','));
    const nextUrl = `${opts.signInBasePath}?${qs.toString()}#stand-${opts.selectedStand}`;
    router.push(`/sign-in?next=${encodeURIComponent(nextUrl)}`);
  }, [router, opts.slug, opts.selectedStand, opts.signInBasePath]);

  const handleHoldReserved = useCallback(async () => {
    if (opts.selectedIds.length === 0 || submittingRef.current) return;
    if (opts.viewerState === 'guest') { redirectToSignIn(opts.selectedIds); return; }
    submittingRef.current = true; setSubmitting(true);
    try { await runReservedHold(opts, redirectToSignIn); }
    catch { opts.setErrorMsg(opts.labels.booking.unknownError); }
    finally { submittingRef.current = false; setSubmitting(false); }
  }, [opts, redirectToSignIn]);

  const handleHoldStanding = useCallback(async (count: number) => {
    if (submittingRef.current || !opts.activeStandId) return;
    if (opts.viewerState === 'guest') { redirectToSignIn([]); return; }
    submittingRef.current = true; setSubmitting(true); opts.setErrorMsg(null); opts.setStatusMsg(null);
    try {
      const res = await opts.onHoldGeneral({ raceDayId: opts.raceDayId, standId: opts.activeStandId, count, locale: opts.locale });
      if (res.ok) {
        publishHold({ order: res.order, serverTime: res.serverTime });
        opts.setStatusMsg(holdSuccessText(res.order, opts.labels));
        void opts.refreshStand(opts.selectedStand);
      } else if (res.error.code === 'UNAUTHENTICATED') redirectToSignIn([]);
      else opts.setErrorMsg(mapHoldErrorText(res.error, [], opts.labels));
    } catch { opts.setErrorMsg(opts.labels.booking.unknownError); }
    finally { submittingRef.current = false; setSubmitting(false); }
  }, [opts, redirectToSignIn]);

  const handleBestSeats = useCallback(async (input: { count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean }) => {
    if (opts.viewerState === 'guest') { redirectToSignIn([]); return; }
    setBestSubmitting(true); setBestMsg(null);
    try { setBestMsg(await runBestSeatsHold(opts, input, redirectToSignIn)); }
    catch { setBestMsg({ kind: 'error', text: opts.labels.booking.unknownError }); }
    finally { setBestSubmitting(false); }
  }, [opts, redirectToSignIn]);

  return { submitting, bestSubmitting, bestMsg, handleHoldReserved, handleHoldStanding, handleBestSeats };
}
