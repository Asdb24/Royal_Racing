'use client';

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { BOOKING_LIMIT_BOUNDS } from '@/lib/booking-limits';
import { seatKey } from './geometry';
import { formatLabel } from './labels';
import {
  parseStandFiltersFromSearch,
  writeStandFiltersToParams,
  type StandFilterState,
} from './stand-filter-logic';
import type { StandCode, StandSummary } from './types';
import type { AvailabilityPayload, AvailabilitySeatDto } from './use-availability-poll';

const DEFAULT_DRAFT_LIMIT: number = BOOKING_LIMIT_BOUNDS.ticketsPerDay.max;

function draftStorageKey(slug: string): string {
  return `rr_seat_draft:${slug}`;
}

export interface StoredSeatDraft {
  stand: StandCode;
  seatIds: number[];
}

export function readStoredSeatDraft(slug: string, maxTickets = DEFAULT_DRAFT_LIMIT): StoredSeatDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(draftStorageKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSeatDraft>;
    const validStand =
      parsed.stand === 'bend' ||
      parsed.stand === 'main' ||
      parsed.stand === 'finish' ||
      parsed.stand === 'standing';
    if (!validStand || !Array.isArray(parsed.seatIds)) return null;
    return {
      stand: parsed.stand!,
      seatIds: parsed.seatIds
        .filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0)
        .slice(0, Math.max(1, maxTickets)),
    };
  } catch {
    return null;
  }
}

export function saveStoredSeatDraft(
  slug: string,
  stand: StandCode,
  seatIds: readonly number[],
  maxTickets = DEFAULT_DRAFT_LIMIT,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (seatIds.length === 0) {
      window.sessionStorage.removeItem(draftStorageKey(slug));
    } else {
      window.sessionStorage.setItem(
        draftStorageKey(slug),
        JSON.stringify({ stand, seatIds: seatIds.slice(0, Math.max(1, maxTickets)) }),
      );
    }
  } catch {
    // Ignore storage quota errors.
  }
}

export function useUrlSync({
  slug,
  stand,
  seatIds,
  filters,
  enabled,
  maxTickets = DEFAULT_DRAFT_LIMIT,
}: {
  slug: string;
  stand: StandCode;
  seatIds: readonly number[];
  filters: StandFilterState;
  enabled: boolean;
  maxTickets?: number;
}) {
  const syncUrl = useCallback(() => {
    if (!enabled || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('stand', stand);
    if (seatIds.length > 0) {
      url.searchParams.set('seats', seatIds.join(','));
    } else {
      url.searchParams.delete('seats');
    }
    writeStandFiltersToParams(url.searchParams, filters);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [enabled, stand, seatIds, filters]);

  useEffect(() => {
    syncUrl();
    saveStoredSeatDraft(slug, stand, seatIds, maxTickets);
  }, [syncUrl, slug, stand, seatIds, maxTickets]);
}

export function readInitialFilters(): StandFilterState {
  if (typeof window === 'undefined') {
    return { maxPriceMinor: null, coveredOnly: false, finishViewOnly: false, availableOnly: false, wheelchairOnly: false };
  }
  return parseStandFiltersFromSearch(window.location.search);
}

export function readInitialSeatIdsFromUrl(maxTickets = DEFAULT_DRAFT_LIMIT): number[] {
  if (typeof window === 'undefined') return [];
  const raw = new URLSearchParams(window.location.search).get('seats');
  if (!raw) return [];
  return [...new Set(
    raw
      .split(',')
      .map((part) => Number.parseInt(part.trim(), 10))
      .filter((n) => Number.isInteger(n) && n > 0),
  )].slice(0, Math.max(1, maxTickets));
}

function isStandCode(raw: string | null): raw is StandCode {
  return raw === 'bend' || raw === 'main' || raw === 'finish' || raw === 'standing';
}

interface DraftSyncOpts {
  slug: string;
  initialStandCode: StandCode;
  initialSeats: readonly AvailabilitySeatDto[];
  standsMeta: readonly StandSummary[];
  draftTakenTemplate: string;
  maxTickets?: number;
  setFilters: (next: StandFilterState) => void;
  setSelectedStand: (code: StandCode) => void;
  setSelectedIds: Dispatch<SetStateAction<number[]>>;
  setErrorMsg: (msg: string | null) => void;
  refreshAvailability: (code: StandCode) => Promise<AvailabilityPayload | null>;
}

function partitionDraftSeats(
  draftIds: readonly number[],
  initialSeats: readonly AvailabilitySeatDto[],
): { availableIds: number[]; takenLabels: string[] } {
  const byId = new Map(initialSeats.map((s) => [s.id, s]));
  const availableIds: number[] = [];
  const takenLabels: string[] = [];
  for (const id of draftIds) {
    const seat = byId.get(id);
    if (seat && (seat.state === 'sold' || seat.state === 'held' || seat.state === 'waitlist_held')) {
      takenLabels.push(seatKey(seat.row, seat.number));
    } else {
      availableIds.push(id);
    }
  }
  return { availableIds, takenLabels };
}

/** Only drops seats, so a choice made while the answer was on its way stays. */
function dropTakenSeats(opts: DraftSyncOpts, draftIds: readonly number[], seats: readonly AvailabilitySeatDto[]): void {
  const { availableIds, takenLabels } = partitionDraftSeats(draftIds, seats);
  const taken = new Set(draftIds.filter((id) => !availableIds.includes(id)));
  opts.setSelectedIds((chosen) => chosen.filter((id) => !taken.has(id)));
  if (takenLabels.length > 0) {
    opts.setErrorMsg(formatLabel(opts.draftTakenTemplate, { seats: takenLabels.join(', ') }));
  }
}

export async function applyInitialSeatDraft(opts: DraftSyncOpts, isCancelled: () => boolean = () => false): Promise<void> {
  opts.setFilters(readInitialFilters());
  const urlStand = new URLSearchParams(window.location.search).get('stand');
  const hashStand = window.location.hash.replace(/^#stand-/, '');
  const hasUrlStand = isStandCode(urlStand) || isStandCode(hashStand);
  const fromUrl = readInitialSeatIdsFromUrl(opts.maxTickets);
  const stored = readStoredSeatDraft(opts.slug, opts.maxTickets);

  if (
    !hasUrlStand &&
    fromUrl.length === 0 &&
    stored &&
    stored.seatIds.length > 0 &&
    opts.standsMeta.some((s) => s.code === stored.stand)
  ) {
    opts.setSelectedIds([...stored.seatIds]);
    if (stored.stand === opts.initialStandCode) {
      dropTakenSeats(opts, stored.seatIds, opts.initialSeats);
      return;
    }
    opts.setSelectedStand(stored.stand);
    const payload = await opts.refreshAvailability(stored.stand);
    if (payload && !isCancelled()) dropTakenSeats(opts, stored.seatIds, payload.seats);
    return;
  }

  const draftIds =
    fromUrl.length > 0
      ? fromUrl
      : stored && stored.stand === opts.initialStandCode && stored.seatIds.length > 0
        ? stored.seatIds
        : [];
  if (draftIds.length > 0) {
    opts.setSelectedIds([...draftIds]);
    dropTakenSeats(opts, draftIds, opts.initialSeats);
  }

  if (isStandCode(hashStand) && opts.standsMeta.some((s) => s.code === hashStand)) {
    opts.setSelectedStand(hashStand);
    void opts.refreshAvailability(hashStand);
  }
}

export function useInitialSeatDraftSync(opts: DraftSyncOpts) {
  const syncedRef = useRef(false);
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    if (syncedRef.current) return;
    syncedRef.current = true;
    let cancelled = false;
    const syncTimer = window.setTimeout(() => {
      void applyInitialSeatDraft(optsRef.current, () => cancelled);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(syncTimer);
    };
  }, []);
}
