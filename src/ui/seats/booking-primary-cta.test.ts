import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { HoldBarOrder } from './hold-bar';
import { getSeatLabels } from './labels';
import { BestSeatsPicker } from './best-seats-picker';
import { SeatSummaryPanel } from './seat-summary-panel';
import { StandingPicker } from './standing-picker';
import type { SeatItem, StandSummary } from './types';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const labels = getSeatLabels('en');
const selectedSeats: SeatItem[] = [
  { id: 101, row: 'E', number: 9, block: 2, type: 'standard', state: 'mine' },
  { id: 102, row: 'E', number: 10, block: 2, type: 'standard', state: 'mine' },
];
const holdOrder: HoldBarOrder = {
  orderId: 50, code: 'RRHOLD2345', expiresAt: new Date(Date.now() + 600_000).toISOString(),
  totalMinor: 10000, currency: 'USD', raceDaySlug: 'test-day', extensionsLeft: 2, holdDurationSeconds: 600,
  items: [
    { seatId: 101, standCode: 'main', row: 'E', number: 9, priceMinor: 5000 },
    { seatId: 102, standCode: 'main', row: 'E', number: 10, priceMinor: 5000 },
  ],
};

function renderSummary(extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(SeatSummaryPanel, {
    selectedSeats, priceMinor: 5000, currency: 'USD', maxSeats: 6, locale: 'en',
    labels: labels.booking, submitting: false, errorMessage: null, statusMessage: null,
    viewerState: 'verified', verifyHref: '/verify', onRemoveSeat: vi.fn(), onHold: vi.fn(), ...extra,
  }));
}

describe('Item 2: post-hold primary button in seat booking area', () => {
  it('replaces Hold seats with Go to checkout after holding matching seats', () => {
    const beforeHtml = renderSummary();
    expect(beforeHtml).toContain(labels.booking.holdAction);
    expect(beforeHtml).not.toContain('data-testid="booking-checkout-link"');

    const heldHtml = renderSummary({ checkoutHref: `/checkout/${holdOrder.code}`, checkoutLabel: labels.holdBar.checkoutAction });
    expect(heldHtml).toContain('data-testid="booking-checkout-link"');
    expect(heldHtml).toContain(`/checkout/${holdOrder.code}`);
    expect(heldHtml).toContain(labels.holdBar.checkoutAction);
    expect(heldHtml).not.toContain(labels.booking.holdAction);
  });

  it('shows Go to checkout in StandingPicker when held count matches', () => {
    const html = renderToStaticMarkup(createElement(StandingPicker, {
      standName: 'Railside', priceMinor: 2000, currency: 'USD', freeCount: 100, maxTickets: 6,
      locale: 'en', labels: labels.booking, submitting: false, errorMessage: null,
 statusMessage: null,
      viewerState: 'verified', verifyHref: '/verify', onHold: vi.fn(), count: 2,
      onCountChange: vi.fn(), checkoutHref: '/checkout/RRHOLD2345', checkoutLabel: labels.holdBar.checkoutAction,
    }));
    expect(html).toContain('data-testid="booking-checkout-link"');
    expect(html).not.toContain(labels.booking.standingHoldAction);
  });

  it('keeps BestSeatsPicker button secondary so there are not two competing primary buttons', () => {
    const stands: StandSummary[] = [{
      code: 'main', kind: 'reserved', name: 'Main Grandstand', description: '180 seats',
      priceMinor: 5000, currency: 'USD', covered: true, viewLabel: 'Full view', freeCount: 100, wheelchairFreeCount: 4,
    }];
    const html = renderToStaticMarkup(createElement(BestSeatsPicker, {
      stands, currency: 'USD', locale: 'en', labels: labels.bestSeats, submitting: false, message: null, onSubmit: vi.fn(),
    }));
    expect(html).not.toMatch(/<button[^>]*type="submit"[^>]*\bbg-ink\b/);
  });
});
