'use client';

import { useCallback, useMemo, useState } from 'react';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { BestSeatsPicker } from './best-seats-picker';
import type { HoldBarOrder } from './hold-bar';
import { mapHoldErrorText } from './hold-error-text';
import { countStandingHeld, resolveReservedCheckoutHref, resolveStandingCheckoutHref } from './hold-match';
import { getSeatLabels } from './labels';
import styles from './race-day-booking.module.css';
import { SeatBookingWorkspace } from './seat-booking-workspace';
import { StandCompare } from './stand-compare';
import { EMPTY_STAND_FILTERS, filterStands, type StandFilterState } from './stand-filter-logic';
import { StandFinder } from './stand-finder';
import { StandPicker } from './stand-picker';
import type {
  SeatFocusTarget,
  SeatItem,
  SeatLocale,
  StandCode,
  StandSummary,
  TrackDirection,
  TrackDiscipline,
  TrackSurface,
} from './types';
import {
  useAvailabilityPoll,
  type AvailabilityPayload,
  type AvailabilitySeatDto,
  type AvailabilityStandDto,
} from './use-availability-poll';
import { useHoldHandlers, type HoldActionResponse } from './use-hold-handlers';
import { useLiveHold } from './use-hold';
import { useBookingCheckoutFlag } from './use-hold-bar-sync';
import type { RaceDayWaitlistData } from '@/ui/waitlist/types';
import { useInitialSeatDraftSync, useUrlSync } from './use-seat-draft';

export type { HoldActionResponse };

export interface RaceDayBookingProps {
  raceDayId: number;
  slug: string;
  locale: SeatLocale;
  standsMeta: readonly StandSummary[];
  standIdByCode: Partial<Record<StandCode, number>>;
  trackViews: Partial<Record<StandCode, string>>;
  surface: TrackSurface;
  direction: TrackDirection;
  discipline: TrackDiscipline;
  maxTickets: number;
  holdMinutes?: number;
  initialStandCode: StandCode;
  initialStands: readonly AvailabilityStandDto[];
  initialSeats: readonly AvailabilitySeatDto[];
  initialServerTime: string;
  initialSalesStatus: AvailabilityPayload['salesStatus'];
  initialSeatIds?: readonly number[];
  initialErrorCode?: string | null;
  initialTakenIds?: readonly number[];
  initialHoldOrder?: HoldBarOrder | null;
  initialHoldServerTime?: string | null;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo?: boolean;
  canBook: boolean;
  canWaitlist?: boolean;
  waitlistData?: RaceDayWaitlistData | null;
  ballotClaimMode?: boolean;
  showPrices?: boolean;
  signInBasePath: string;
  verifyHref: string;
  onHoldSeats: (input: { raceDayId: number; seatIds: number[]; locale: SeatLocale }) => Promise<HoldActionResponse>;
  onHoldGeneral: (input: { raceDayId: number; standId: number; count: number; locale: SeatLocale }) => Promise<HoldActionResponse>;
  onHoldBestSeats: (input: { raceDayId: number; count: number; maxPriceMinor?: number; standCode?: StandCode; wheelchair?: boolean; locale: SeatLocale }) => Promise<HoldActionResponse>;
  courseSlot?: (ctx: { visibleStands: readonly StandCode[]; selectedStand: StandCode; hoveredStand: StandCode | null; onSelect: (code: StandCode) => void; onHover: (code: StandCode | null) => void }) => React.ReactNode;
}

function firstValidTime(...times: string[]): number {
  return times.map((time) => Date.parse(time)).find(Number.isFinite) ?? 0;
}

function mergeStandSummaries(
  standsMeta: readonly StandSummary[],
  liveStands: readonly AvailabilityStandDto[],
): StandSummary[] {
  const byCode = new Map(liveStands.map((s) => [s.standCode, s]));
  return standsMeta.map((meta) => {
    const live = byCode.get(meta.code);
    return live
      ? { ...meta, freeCount: live.free, wheelchairFreeCount: live.wheelchairFree, priceMinor: live.priceMinor, currency: live.currency, waitlistCount: live.waitlistCount ?? meta.waitlistCount, hasWaitlist: live.hasWaitlist ?? meta.hasWaitlist }
      : meta;
  });
}

/** While people wait for a stand, its free seats are theirs first, so nobody else sees them as free. */
function seatsAsShown(seats: readonly SeatItem[], selectedIds: readonly number[], queueFirst: boolean): SeatItem[] {
  const mine = new Set(selectedIds);
  return seats.map((s) => {
    const state = s.state === 'mine' && !mine.has(Number(s.id)) ? 'free' : s.state;
    return { ...s, state: queueFirst && state === 'free' ? 'waitlist_held' : state };
  });
}

export function RaceDayBooking(props: RaceDayBookingProps) {
  const {
    raceDayId, slug, locale, standsMeta, standIdByCode, trackViews,
    surface, direction, discipline, maxTickets, holdMinutes = DEFAULT_BOOKING_LIMITS.holdMinutes, initialStandCode,
    initialStands, initialSeats, initialServerTime, initialSalesStatus,
    initialSeatIds = [], initialErrorCode = null, initialTakenIds = [],
    initialHoldOrder = null, initialHoldServerTime = null,
    viewerState, viewerIsDemo = false, canBook, canWaitlist = false, waitlistData = null, ballotClaimMode = false, showPrices = true, signInBasePath, verifyHref,
    onHoldSeats, onHoldGeneral, onHoldBestSeats, courseSlot,
  } = props;

  const labels = getSeatLabels(locale);
  const [selectedStand, setSelectedStand] = useState<StandCode>(initialStandCode);
  const [hoveredStand, setHoveredStand] = useState<StandCode | null>(null);
  const [compareCodes, setCompareCodes] = useState<StandCode[]>([]);
  const [filters, setFilters] = useState<StandFilterState>(EMPTY_STAND_FILTERS);
  const [standingCount, setStandingCount] = useState<number>(() =>
    Math.max(1, countStandingHeld(initialHoldOrder, slug)),
  );
  const syncedHold = useLiveHold(initialHoldOrder, initialHoldServerTime);
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    initialSeatIds.length > 0
      ? [...initialSeatIds]
      : initialSeats.filter((s) => s.state === 'mine').map((s) => s.id),
  );
  const [activeSeat, setActiveSeat] = useState<SeatFocusTarget | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(() =>
    initialErrorCode
      ? mapHoldErrorText(
          { code: initialErrorCode, seatIds: [...initialTakenIds] },
          initialSeats.map((s) => ({ ...s, block: 1 })),
          labels,
          maxTickets,
        )
      : null,
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const isInteractive = canBook || canWaitlist;
  const poll = useAvailabilityPoll({
    slug, standCode: selectedStand, initialStands, initialSeats, initialServerTime, initialSalesStatus, enabled: isInteractive,
  });

  useInitialSeatDraftSync({
    slug,
    initialStandCode,
    initialSeats,
    standsMeta,
    draftTakenTemplate: labels.booking.draftTakenNotice,
    maxTickets,
    setFilters,
    setSelectedStand,
    setSelectedIds,
    setErrorMsg,
    refreshAvailability: poll.refresh,
  });

  useUrlSync({ slug, stand: selectedStand, seatIds: selectedIds, filters, enabled: isInteractive, maxTickets });

  const mergedStands = useMemo(() => mergeStandSummaries(standsMeta, poll.stands), [standsMeta, poll.stands]);

  const filteredStands = useMemo(() => filterStands(mergedStands, filters, trackViews), [mergedStands, filters, trackViews]);
  const visibleStandCodes = useMemo(() => filteredStands.map((s) => s.code), [filteredStands]);
  const focusStand = hoveredStand && visibleStandCodes.includes(hoveredStand) ? hoveredStand : visibleStandCodes.includes(selectedStand) ? selectedStand : visibleStandCodes[0];
  const priceOptions = useMemo(() => [...new Set(mergedStands.map((s) => s.priceMinor))].sort((a, b) => a - b), [mergedStands]);
  const activeStand = useMemo(() => mergedStands.find((s) => s.code === selectedStand) ?? mergedStands[0]!, [mergedStands, selectedStand]);
  const displaySeats = useMemo<SeatItem[]>(() => {
    if (poll.loadedStandCode !== selectedStand) return [];
    return seatsAsShown(poll.seats, selectedIds, canWaitlist && !ballotClaimMode && activeStand.hasWaitlist === true);
  }, [poll.seats, poll.loadedStandCode, selectedStand, selectedIds, canWaitlist, ballotClaimMode, activeStand.hasWaitlist]);
  const selectedIdSet = useMemo(() => new Set<number | string>(selectedIds), [selectedIds]);
  const selectedSeatItems = useMemo(() => displaySeats.filter((s) => selectedIdSet.has(Number(s.id))), [displaySeats, selectedIdSet]);

  const handlers = useHoldHandlers({
    raceDayId, slug, locale, selectedStand, activeStandId: standIdByCode[activeStand.code],
    selectedIds, displaySeats, viewerState, signInBasePath, labels,
    standNameOf: (code) => standsMeta.find((stand) => stand.code === code)?.name ?? code,
    onHoldSeats, onHoldGeneral, onHoldBestSeats,
    refreshStand: poll.refresh, setSelectedIds, setSelectedStand, setErrorMsg, setStatusMsg,
  });

  const handleSelectStand = useCallback((code: StandCode) => {
    if (code === selectedStand) return;
    setSelectedStand(code);
    setSelectedIds([]);
    setActiveSeat(null);
    setErrorMsg(null);
    setStatusMsg(null);
    void poll.refresh(code);
  }, [selectedStand, poll]);

  const handleToggleSeat = useCallback((seat: SeatItem) => {
    const id = Number(seat.id);
    setErrorMsg(null);
    setStatusMsg(null);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= maxTickets ? prev : [...prev, id]));
  }, [maxTickets]);

  const toggleCompare = useCallback((code: StandCode) => {
    setCompareCodes((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : prev.length >= 3 ? prev : [...prev, code]));
  }, []);

  const primaryCurrency = mergedStands[0]?.currency ?? 'USD';
  const effectiveNowMs = firstValidTime(poll.serverTime, initialServerTime);
  const reservedCheckoutHref = resolveReservedCheckoutHref(syncedHold, slug, activeStand.code, selectedIds, effectiveNowMs);
  const standingCheckoutHref = resolveStandingCheckoutHref(syncedHold, slug, standingCount, effectiveNowMs);
  useBookingCheckoutFlag(
    canBook &&
      (activeStand.kind === 'general'
        ? Boolean(standingCheckoutHref) || activeStand.freeCount > 0
        : Boolean(reservedCheckoutHref) || selectedIds.length > 0),
  );

  return (
    <div className="mt-6">
      <KeepEarlyInput />
      <div className="grid grid-cols-1 gap-8 min-[960px]:grid-cols-[minmax(0,1.05fr)_minmax(0,1.25fr)] min-[960px]:items-start">
        <div className="min-w-0 min-[960px]:sticky min-[960px]:top-[calc(var(--rr-header-offset,88px)+12px)] print:static">
          <div className={`${styles.courseStage} ${direction === 'straight' ? styles.courseStageStraight : ''}`} data-course-direction={direction} data-focus-stand={focusStand}>
            {courseSlot?.({ visibleStands: visibleStandCodes, selectedStand, hoveredStand, onSelect: handleSelectStand, onHover: setHoveredStand })}
          </div>
        </div>
        <div className="min-w-0">
          {canBook && !ballotClaimMode ? (
            <StandFinder filters={filters} onChange={setFilters} priceOptions={priceOptions} currency={primaryCurrency} locale={locale} matchCount={filteredStands.length} labels={labels.finder} />
          ) : null}
          <div className="mt-4">
            <StandPicker
              stands={filteredStands} selectedCode={activeStand.code} onSelect={handleSelectStand} onHover={setHoveredStand}
              locale={locale} labels={labels.standPicker} readOnly={!isInteractive} showAvailability={isInteractive} showPrices={showPrices}
              compareCodes={canBook && !ballotClaimMode ? compareCodes : undefined} onToggleCompare={canBook && !ballotClaimMode ? toggleCompare : undefined}
            />
            {canBook && !ballotClaimMode && filteredStands.length === 0 ? <p className="mt-3 text-base text-muted">{labels.finder.noMatches}</p> : null}
          </div>
        </div>
      </div>

      {isInteractive ? (
        <>
          {!canBook || ballotClaimMode ? null : <StandCompare stands={mergedStands} compareCodes={compareCodes} surface={surface} direction={direction} discipline={discipline} locale={locale} labels={labels} onSelectStand={handleSelectStand} onRemoveCompare={toggleCompare} />}
          {!canBook || ballotClaimMode ? null : <BestSeatsPicker stands={mergedStands} currency={primaryCurrency} locale={locale} labels={labels.bestSeats} maxTickets={maxTickets} submitting={handlers.bestSubmitting} message={handlers.bestMsg} onSubmit={handlers.handleBestSeats} />}
          <SeatBookingWorkspace
            raceDayId={raceDayId} slug={slug} activeStandId={standIdByCode[activeStand.code]} signInBasePath={signInBasePath}
            activeStand={activeStand} displaySeats={displaySeats} selectedIdSet={selectedIdSet} selectedSeatItems={selectedSeatItems}
            activeSeat={activeSeat} surface={surface} direction={direction} discipline={discipline} maxTickets={maxTickets} holdMinutes={holdMinutes}
            locale={locale} labels={labels} submitting={handlers.submitting} errorMsg={errorMsg} statusMsg={statusMsg}
            viewerState={viewerState} viewerIsDemo={viewerIsDemo} canWaitlist={canWaitlist && !ballotClaimMode} waitlistData={waitlistData}
            verifyHref={verifyHref} offline={poll.offline} paused={poll.paused} refreshing={poll.manualRefreshing}
            onToggleSeat={handleToggleSeat} onActiveSeatChange={setActiveSeat}
            onHoldReserved={handlers.handleHoldReserved} onHoldStanding={handlers.handleHoldStanding}
            onTogglePause={() => poll.setPaused((p) => !p)} onRefreshNow={() => void poll.refresh(selectedStand, { manual: true })}
            standingHeld={countStandingHeld(syncedHold, slug)} standingCount={standingCount} onStandingCountChange={setStandingCount}
            reservedCheckoutHref={reservedCheckoutHref} standingCheckoutHref={standingCheckoutHref}
          />
        </>
      ) : null}
    </div>
  );
}
