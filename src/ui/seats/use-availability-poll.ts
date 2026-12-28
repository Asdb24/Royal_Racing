'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CurrencyCode, SeatBlock, SeatItem, SeatState, SeatType, StandCode } from './types';

export interface AvailabilityStandDto {
  standCode: StandCode;
  free: number;
  wheelchairFree: number;
  priceMinor: number;
  currency: CurrencyCode;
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
  salesStatus: 'on_sale' | 'closed' | 'cancelled' | 'finished';
  stands: AvailabilityStandDto[];
  seats: AvailabilitySeatDto[];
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

function usePollTimer(active: boolean, refresh: () => Promise<unknown>): void {
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 10_000);
    const onVis = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [active, refresh]);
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
  const [refreshing, setRefreshing] = useState(false);
  const standRef = useRef(opts.standCode);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { standRef.current = opts.standCode; }, [opts.standCode]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const refresh = useCallback(async (targetStand?: StandCode) => {
    const code = targetStand ?? standRef.current;
    standRef.current = code;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRefreshing(true);
    try {
      const url = `/api/race-days/${encodeURIComponent(opts.slug)}/availability?stand=${encodeURIComponent(code)}`;
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) { setOffline(true); return null; }
      const data = (await res.json()) as AvailabilityPayload;
      if (standRef.current !== code) return data;
      setStands(data.stands);
      setSeats(toSeatItems(data.seats));
      setLoadedStandCode(code);
      setServerTime(data.serverTime);
      setSalesStatus(data.salesStatus);
      setOffline(false);
      return data;
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return null;
      setOffline(true);
      return null;
    } finally {
      if (abortRef.current === controller) setRefreshing(false);
    }
  }, [opts.slug]);

  usePollTimer(opts.enabled && !paused, refresh);

  return { stands, seats, loadedStandCode, serverTime, salesStatus, paused, setPaused, offline, refreshing, refresh };
}
