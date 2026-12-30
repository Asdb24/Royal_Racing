import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getSeatLabels } from './labels';
import { RefreshBar, SeatBookingWorkspace } from './seat-booking-workspace';
import { StandingPicker } from './standing-picker';
import { SeatSummaryPanel } from './seat-summary-panel';
import { areSnapshotsEqual, computePollBackoffMs, planRefreshTransition } from './use-availability-poll';
import type { SeatItem, StandSummary } from './types';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const STAND: StandSummary = {
  code: 'finish',
  kind: 'reserved',
  name: 'Finish stand',
  description: '100 seats',
  priceMinor: 3000,
  currency: 'JPY',
  covered: true,
  viewLabel: 'Finish line',
  freeCount: 10,
  wheelchairFreeCount: 0,
};

const SEAT: SeatItem = { id: 1, row: 'A', number: 1, block: 1, type: 'standard', state: 'free' };

describe('use-availability-poll helpers (C-19)', () => {
  it('applies exponential backoff capped at 60 seconds', () => {
    expect(computePollBackoffMs(0)).toBe(10_000);
    expect(computePollBackoffMs(1)).toBe(20_000);
    expect(computePollBackoffMs(2)).toBe(40_000);
    expect(computePollBackoffMs(3)).toBe(60_000);
    expect(computePollBackoffMs(4)).toBe(60_000);
    expect(computePollBackoffMs(10)).toBe(60_000);
  });

  it('detects structurally equal snapshots to avoid redundant state updates', () => {
    const a = {
      salesStatus: 'on_sale' as const,
      stands: [{ standCode: 'finish' as const, free: 5, wheelchairFree: 1, priceMinor: 3000, currency: 'JPY' as const }],
      seats: [SEAT],
    };
    const b = {
      salesStatus: 'on_sale' as const,
      stands: [{ standCode: 'finish' as const, free: 5, wheelchairFree: 1, priceMinor: 3000, currency: 'JPY' as const }],
      seats: [{ ...SEAT }],
    };
    const changed = {
      ...b,
      seats: [{ ...SEAT, state: 'held' as const }],
    };

    expect(areSnapshotsEqual(a, b)).toBe(true);
    expect(areSnapshotsEqual(a, changed)).toBe(false);
  });

  it('plans refresh transitions without letting background polls strand manualRefreshing', () => {
    expect(
      planRefreshTransition({ isManual: false, hasTargetStand: false, inFlightManual: true }),
    ).toBe('skip');
    expect(
      planRefreshTransition({ isManual: true, hasTargetStand: false, inFlightManual: true }),
    ).toBe('start_manual');
    expect(
      planRefreshTransition({ isManual: false, hasTargetStand: true, inFlightManual: true }),
    ).toBe('supersede_manual');
    expect(
      planRefreshTransition({ isManual: false, hasTargetStand: false, inFlightManual: false }),
    ).toBe('start_background');
  });
});

describe('RefreshBar & PendingButton accessibility (C-04, C-19, C-26)', () => {
  it('RefreshBar uses aria-disabled without native disabled and swaps label only when refreshing', () => {
    const labels = getSeatLabels('en').booking;
    const idleHtml = renderToStaticMarkup(
      createElement(RefreshBar, {
        labels,
        offline: false,
        paused: false,
        refreshing: false,
        onTogglePause: () => {},
        onRefreshNow: () => {},
      }),
    );
    expect(idleHtml).toContain(labels.refreshNow);
    expect(idleHtml).not.toContain(labels.refreshing);
    expect(idleHtml).not.toContain('aria-disabled="true"');
    expect(idleHtml).not.toMatch(/disabled=""/);

    const busyHtml = renderToStaticMarkup(
      createElement(RefreshBar, {
        labels,
        offline: false,
        paused: false,
        refreshing: true,
        onTogglePause: () => {},
        onRefreshNow: () => {},
      }),
    );
    expect(busyHtml).toContain(labels.refreshing);
    expect(busyHtml).toContain('aria-disabled="true"');
    expect(busyHtml).toContain('aria-busy="true"');
    expect(busyHtml).not.toMatch(/\sdisabled(?:=""|\s|>)/);
  });

  it('StandingPicker uses aria-disabled without native disabled or opacity-60 while submitting', () => {
    const labels = getSeatLabels('en').booking;
    const html = renderToStaticMarkup(
      createElement(StandingPicker, {
        standName: 'Standing',
        priceMinor: 1000,
        currency: 'JPY',
        freeCount: 10,
        maxTickets: 6,
        locale: 'en',
        labels,
        submitting: true,
        errorMessage: null,
        statusMessage: null,
        viewerState: 'verified',
        verifyHref: '/verify',
        onHold: () => {},
      }),
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain(labels.holdingAction);
    expect(html).not.toContain('disabled:opacity-60');
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?:=""|\s|>)/);
  });
});

describe('SeatSummaryPanel and SeatBookingWorkspace accessibility (C-02, C-04)', () => {
  it('SeatSummaryPanel keeps native disabled when no seats selected and uses aria-disabled when submitting with seats', () => {
    const labels = getSeatLabels('en').booking;
    const emptyHtml = renderToStaticMarkup(
      createElement(SeatSummaryPanel, {
        selectedSeats: [],
        priceMinor: 3000,
        currency: 'JPY',
        maxSeats: 6,
        locale: 'en',
        labels,
        submitting: false,
        errorMessage: null,
        statusMessage: null,
        viewerState: 'verified',
        verifyHref: '/verify',
        onRemoveSeat: () => {},
        onHold: () => {},
      }),
    );
    expect(emptyHtml).toMatch(/<button[^>]*\sdisabled=""/);
    expect(emptyHtml).not.toContain('aria-disabled="true"');

    const busyHtml = renderToStaticMarkup(
      createElement(SeatSummaryPanel, {
        selectedSeats: [SEAT],
        priceMinor: 3000,
        currency: 'JPY',
        maxSeats: 6,
        locale: 'en',
        labels,
        submitting: true,
        errorMessage: null,
        statusMessage: null,
        viewerState: 'verified',
        verifyHref: '/verify',
        onRemoveSeat: () => {},
        onHold: () => {},
      }),
    );
    expect(busyHtml).toContain('aria-disabled="true"');
    expect(busyHtml).toContain(labels.holdingAction);
    expect(busyHtml).not.toMatch(/disabled=""[^>]*>Holding seats/);
  });
});

describe('SeatBookingWorkspace Waitlist locale sign-in fallback (C-02)', () => {
  it('SeatBookingWorkspace renders cleanly with Waitlist locale sign-in fallback', () => {
    const labels = getSeatLabels('ja');
    const html = renderToStaticMarkup(
      createElement(SeatBookingWorkspace, {
        raceDayId: 1,
        slug: 'tokyo-2027-05-30',
        activeStandId: 5,
        activeStand: { ...STAND, freeCount: 0, hasWaitlist: true },
        displaySeats: [],
        selectedIdSet: new Set<number | string>(),
        selectedSeatItems: [],
        activeSeat: null,
        surface: 'turf',
        direction: 'left',
        discipline: 'gallop',
        maxTickets: 6,
        locale: 'ja',
        labels,
        submitting: false,
        errorMsg: null,
        statusMsg: null,
        viewerState: 'guest',
        canWaitlist: true,
        waitlistData: {
          waitlistOfferMinutes: 15,
          serverTimeIso: '2027-05-01T00:00:00.000Z',
          activeByStandCode: {},
        },
        verifyHref: '/ja/verify',
        offline: false,
        paused: false,
        refreshing: false,
        onToggleSeat: () => {},
        onActiveSeatChange: () => {},
        onHoldReserved: () => {},
        onHoldStanding: () => {},
        onTogglePause: () => {},
        onRefreshNow: () => {},
        standingHeld: 0,
        standingCount: 1,
        onStandingCountChange: () => {},
        reservedCheckoutHref: null,
        standingCheckoutHref: null,
      }),
    );
    expect(decodeURIComponent(html)).toContain('/ja/race-days/tokyo-2027-05-30');
  });
});
