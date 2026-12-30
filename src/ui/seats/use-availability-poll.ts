'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CurrencyCode, SeatBlock, SeatItem, SeatState, SeatType, StandCode } from './types';

export interface AvailabilityStandDto {
  standCode: StandCode;
  free: number;
  wheelchairFree: number;
  priceMinor: number;
  currency: CurrencyCode;
  waitlistCount?: number;
  hasWaitlist?: boolean;
}

export interface AvailabilitySeatDto {
  id: number;
  row: string;
  number: number;
  block: number;
  type: SeatType;
  state: SeatState;
}

export interface AvailabilityPayload {
  serverTime: string;
  salesStatus: 'on_sale' | 'closed' | 'cancelled' | 'finished' | 'ballot_only';
  stands: AvailabilityStandDto[];
  seats: AvailabilitySeatDto[];
  ballot?: {
    id: number;
    status: 'scheduled' | 'open' | 'claim_window' | 'completed' | 'cancelled';
    registrationOpensAt: string;
    registrationClosesAt: string;
    claimEndsAt: string | null;
    seedCommitment: string;
    viewerEntry: {
      id: number;
      standId: number;
      standCode: StandCode;
      quantity: number;
      status: 'submitted' | 'withdrawn' | 'won' | 'lost' | 'claimed' | 'expired' | 'cancelled';
      claimExpiresAt: string | null;
    } | null;
  } | null;
}

export function computePollBackoffMs(failureCount: number): number {
  return Math.min(60_000, 10_000 * 2 ** Math.max(0, failureCount));
}

export type RefreshTransition = 'skip' | 'start_manual' | 'supersede_manual' | 'start_background';

export function planRefreshTransition(input: {
  isManual: boolean;
  hasTargetStand: boolean;
  inFlightManual: boolean;
}): RefreshTransition {
  if (!input.isManual && !input.hasTargetStand && input.inFlightManual) return 'skip';
  if (input.isManual) return 'start_manual';
  if (input.inFlightManual) return 'supersede_manual';
  return 'start_background';
}

export interface AvailabilitySnapshot {
  salesStatus: AvailabilityPayload['salesStatus'];
  stands: readonly AvailabilityStandDto[];
  seats: readonly SeatItem[];
}

export function areSnapshotsEqual(prev: AvailabilitySnapshot, next: AvailabilitySnapshot): boolean {
  if (prev.salesStatus !== next.salesStatus) return false;
  if (prev.stands.length !== next.stands.length || prev.seats.length !== next.seats.length) return false;
  for (let i = 0; i < prev.stands.length; i += 1) {
    const a = prev.stands[i]!;
    const b = next.stands[i]!;
    if (
      a.standCode !== b.standCode || a.free !== b.free || a.wheelchairFree !== b.wheelchairFree ||
      a.priceMinor !== b.priceMinor || a.currency !== b.currency ||
      a.waitlistCount !== b.waitlistCount || a.hasWaitlist !== b.hasWaitlist
    ) {
      return false;
    }
  }
  for (let i = 0; i < prev.seats.length; i += 1) {
    const a = prev.seats[i]!;
    const b = next.seats[i]!;
    if (a.id !== b.id || a.row !== b.row || a.number !== b.number || a.block !== b.block || a.type !== b.type || a.state !== b.state) {
      return false;
    }
  }
  return true;
}

export function toSeatItems(seats: readonly AvailabilitySeatDto[]): SeatItem[] {
  return seats.map((s) => ({
    id: s.id,
    row: s.row,
    number: s.number,
    block: Math.max(1, Math.min(4, s.block)) as SeatBlock,
    type: s.type,
    state: s.state,
  }));
}

function usePollTimer(
  active: boolean,
  refresh: (targetStand?: StandCode, options?: { manual?: boolean }) => Promise<unknown>,
  getDelayMs: () => number,
  resetBackoff: () => void,
): void {
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let timeoutId: number | null = null;

    const schedule = () => {
      if (disposed) return;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        timeoutId = null;
        if (disposed) return;
        if (!document.hidden) {
          void refresh(undefined, { manual: false }).finally(schedule);
        } else {
          schedule();
        }
      }, getDelayMs());
    };

    const wake = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      resetBackoff();
      void refresh(undefined, { manual: false }).finally(schedule);
    };
    const onVis = () => { if (!document.hidden) wake(); };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) wake(); };

    schedule();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      disposed = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [active, refresh, getDelayMs, resetBackoff]);
}

async function fetchAvailabilityJson(
  slug: string,
  code: StandCode,
  signal: AbortSignal,
): Promise<{ ok: true; data: AvailabilityPayload } | { ok: false; aborted: boolean }> {
  try {
    const url = `/api/race-days/${encodeURIComponent(slug)}/availability?stand=${encodeURIComponent(code)}`;
    const res = await fetch(url, { cache: 'no-store', signal });
    if (!res.ok) return { ok: false, aborted: false };
    return { ok: true, data: (await res.json()) as AvailabilityPayload };
  } catch (err) {
    return { ok: false, aborted: (err as { name?: string }).name === 'AbortError' };
  }
}

export function useAvailabilityPoll(opts: {
  slug: string;
  standCode: StandCode;
  initialStands: readonly AvailabilityStandDto[];
  initialSeats: readonly AvailabilitySeatDto[];
  initialServerTime: string;
  initialSalesStatus: AvailabilityPayload['salesStatus'];
  enabled: boolean;
}) {
  const [stands, setStands] = useState<readonly AvailabilityStandDto[]>(opts.initialStands);
  const [seats, setSeats] = useState<SeatItem[]>(() => toSeatItems(opts.initialSeats));
  const [loadedStandCode, setLoadedStandCode] = useState<StandCode>(opts.standCode);
  const [serverTime, setServerTime] = useState(opts.initialServerTime);
  const [salesStatus, setSalesStatus] = useState(opts.initialSalesStatus);
  const [paused, setPaused] = useState(false);
  const [offline, setOffline] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const standRef = useRef(opts.standCode);
  const loadedStandRef = useRef(opts.standCode);
  const snapshotRef = useRef<AvailabilitySnapshot>({
    salesStatus: opts.initialSalesStatus, stands: opts.initialStands, seats: toSeatItems(opts.initialSeats),
  });
  const failureCountRef = useRef(0);
  const inFlightManualRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { standRef.current = opts.standCode; }, [opts.standCode]);
  useEffect(() => () => abortRef.current?.abort(), []);
  const getDelayMs = useCallback(() => computePollBackoffMs(failureCountRef.current), []);
  const resetBackoff = useCallback(() => { failureCountRef.current = 0; }, []);

  const refresh = useCallback(async (targetStand?: StandCode, options?: { manual?: boolean }) => {
    const isManual = options?.manual === true;
    const transition = planRefreshTransition({ isManual, hasTargetStand: targetStand !== undefined, inFlightManual: inFlightManualRef.current });
    if (transition === 'skip') return null;
    const code = targetStand ?? standRef.current;
    standRef.current = code;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (transition === 'start_manual') { failureCountRef.current = 0; inFlightManualRef.current = true; setManualRefreshing(true); }
    else if (transition === 'supersede_manual') { inFlightManualRef.current = false; setManualRefreshing(false); }
    const result = await fetchAvailabilityJson(opts.slug, code, controller.signal);
    if (isManual && abortRef.current === controller) { inFlightManualRef.current = false; setManualRefreshing(false); }
    if (!result.ok) { if (!result.aborted) { failureCountRef.current += 1; setOffline(true); } return null; }
    if (standRef.current !== code) return null;
    failureCountRef.current = 0;
    const nextSeats = toSeatItems(result.data.seats);
    const nextSnapshot: AvailabilitySnapshot = { salesStatus: result.data.salesStatus, stands: result.data.stands, seats: nextSeats };
    const unchanged = loadedStandRef.current === code && areSnapshotsEqual(snapshotRef.current, nextSnapshot);
    if (!unchanged) {
      snapshotRef.current = nextSnapshot;
      loadedStandRef.current = code;
      setStands(result.data.stands); setSeats(nextSeats); setLoadedStandCode(code); setSalesStatus(result.data.salesStatus);
    }
    if (!unchanged || isManual) setServerTime(result.data.serverTime);
    setOffline(false);
    return result.data;
  }, [opts.slug]);

  usePollTimer(opts.enabled && !paused, refresh, getDelayMs, resetBackoff);
  return { stands, seats, loadedStandCode, serverTime, salesStatus, paused, setPaused, offline, refreshing: manualRefreshing, manualRefreshing, refresh };
}
