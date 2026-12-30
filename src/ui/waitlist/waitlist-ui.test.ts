import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { getSeatLabels } from '@/ui/seats/labels';
import { NoJsSeatForm } from '@/ui/seats/no-js-seat-form';
import { SeatList } from '@/ui/seats/seat-list';
import { SeatNode } from '@/ui/seats/seat-node';
import { SeatGlyph } from '@/ui/seats/seat-glyphs';
import type { AdminStandPriceRow } from '@/modules/admin';
import {
  AccountWaitlistClient,
  AdminRaceDayWaitlistPanel,
  INITIAL_WAITLIST_FORM_STATE,
  WaitlistEntryRow,
  WaitlistJoinForm,
  WaitlistNoJsStandNav,
  WaitlistOfferCard,
  WaitlistStandPanel,
  type WaitlistEntryDetail,
} from './index';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => ({ bend: 'Bend stand', main: 'Main stand', finish: 'Finish stand', standing: 'Standing area' }[key] ?? key),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const SERVER_NOW = '2027-05-01T12:00:00.000Z';
const FUTURE_EXPIRY = '2027-05-01T12:25:00.000Z';

function makeEntry(overrides: Partial<WaitlistEntryDetail> = {}): WaitlistEntryDetail {
  return {
    id: 42,
    raceDayId: 10,
    raceDaySlug: 'tokyo-2027-05-30',
    onDate: '2027-05-30',
    venueNameEn: 'Tokyo Racecourse',
    venueNameJa: '東京競馬場',
    venueTimezone: 'Asia/Tokyo',
    raceDayStatus: 'on_sale',
    salesClosed: false,
    standId: 3,
    standCode: 'finish',
    standKind: 'reserved',
    standName: 'Finish stand',
    quantity: 2,
    status: 'waiting',
    position: 2,
    offeredPriceMinor: null,
    currency: 'JPY',
    offerExpiresAtIso: null,
    orderCode: null,
    heldSeats: [],
    includesWheelchairSeats: false,
    isDemo: false,
    createdAtIso: '2027-05-01T10:00:00.000Z',
    resolvedAtIso: null,
    ...overrides,
  };
}

describe('WaitlistStandPanel and WaitlistJoinForm SSR', () => {
  it('shows full stand heading, two-sentence explanation, join form, and demo notice across locales', async () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const messages = await loadMessages(locale);
      const html = renderToStaticMarkup(
        createElement(Provider, { locale, messages, timeZone: 'UTC' },
          createElement(WaitlistStandPanel, {
            raceDayId: 10, standId: 3, standCode: 'finish', standKind: 'reserved',
            standName: 'Finish stand', slug: 'tokyo-2027-05-30', locale, maxTickets: 6,
            waitlistOfferMinutes: 30, serverTimeIso: SERVER_NOW,
            viewerState: 'verified', viewerIsDemo: true,
            signInBasePath: '/race-days/tokyo-2027-05-30', verifyHref: '/verify', viewerEntry: null,
          }),
        ),
      );
      expect(html, locale).toContain('waitlist-quantity');
      expect(html, locale).toContain('30');
      expect(html, locale).toContain(locale === 'en' ? 'Demo account' : locale === 'ja' ? 'デモアカウント' : 'Tài khoản demo');
      expect(html, locale).toContain('data-rr-form-error-summary');
    }
  });

  it('shows guest sign-in prompt, unverified verify prompt, and queue position with leave button', () => {
    const guestHtml = renderToStaticMarkup(
      createElement(WaitlistJoinForm, {
        raceDayId: 10, standId: 3, standCode: 'finish', slug: 'tokyo-2027-05-30',
        locale: 'en', maxTickets: 6, viewerState: 'guest', viewerIsDemo: false,
        signInBasePath: '/race-days/tokyo-2027-05-30', verifyHref: '/verify',
        state: INITIAL_WAITLIST_FORM_STATE, formAction: () => {},
      }),
    );
    expect(guestHtml).toContain('Sign in to join');
    expect(guestHtml).toContain('/sign-in?next=');

    const waitingHtml = renderToStaticMarkup(
      createElement(WaitlistStandPanel, {
        raceDayId: 10, standId: 3, standCode: 'finish', standKind: 'reserved',
        standName: 'Finish stand', slug: 'tokyo-2027-05-30', locale: 'en', maxTickets: 6,
        waitlistOfferMinutes: 30, serverTimeIso: SERVER_NOW,
        viewerState: 'verified', viewerIsDemo: false,
        signInBasePath: '/race-days/tokyo-2027-05-30', verifyHref: '/verify',
        viewerEntry: makeEntry({ status: 'waiting', position: 2 }),
      }),
    );
    expect(waitingHtml).toContain('Position #2');
    expect(waitingHtml).toContain('Leave waiting list');
  });
});

describe('WaitlistOfferCard and resolved entry states', () => {
  it('shows seats, locked price, quiet screen-reader countdown, single primary CTA, and wheelchair note', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(WaitlistOfferCard, {
          entry: makeEntry({
            status: 'offered',
            offeredPriceMinor: 5000,
            offerExpiresAtIso: FUTURE_EXPIRY,
            heldSeats: [
              { row: 'E', number: 9, type: 'wheelchair' },
              { row: 'E', number: 10, type: 'companion' },
            ],
            includesWheelchairSeats: true,
          }),
          serverTimeIso: SERVER_NOW,
          locale: 'en',
          showContextHeader: true,
        }),
      ),
    );
    expect(html).toContain('E9, E10');
    expect(html).toContain('¥5,000');
    expect(html).toContain('¥10,000');
    expect(html).toContain('aria-live="off"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Claim and pay');
    expect(html).toContain('Includes accessible wheelchair seating');
    expect(html).toContain('Decline this offer');
    expect(html).not.toContain(messages.waitlist.resolved.expired);
    expect(html).not.toContain(messages.waitlist.errorSummaryTitle);
  });

  it('keeps persistent status and alert regions in AccountWaitlistClient when lists are empty (C-03)', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(AccountWaitlistClient, {
          openOffers: [],
          activeWaiting: [],
          serverTimeIso: SERVER_NOW,
          waitlistOfferMinutes: 30,
          viewerIsDemo: false,
          locale: 'en',
          initialStatusMessage: 'You have left the waiting list.',
          initialStatusAttemptId: 1,
        }),
      ),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-rr-form-error-summary=""');
    expect(html).toContain('You have left the waiting list.');
  });
});

describe('Waitlist lifted leaveAction suppression and stand wrapper stability (C-03)', () => {
  it('suppresses child FormStatusBanner and FormErrorSummary when lifted leaveAction is passed', async () => {
    const messages = await loadMessages('en');
    const leaveAction = vi.fn();
    const rowHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(WaitlistEntryRow, {
          entry: makeEntry({ status: 'waiting' }),
          waitlistOfferMinutes: 30,
          locale: 'en',
          leaveAction,
          leaveState: INITIAL_WAITLIST_FORM_STATE,
        }),
      ),
    );
    expect(rowHtml).not.toContain('data-rr-form-status=""');
    expect(rowHtml).not.toContain('data-rr-form-error-summary=""');

    const cardHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(WaitlistOfferCard, {
          entry: makeEntry({
            status: 'offered',
            offeredPriceMinor: 5000,
            offerExpiresAtIso: FUTURE_EXPIRY,
            heldSeats: [{ row: 'A', number: 1, type: 'standard' }],
          }),
          serverTimeIso: SERVER_NOW,
          locale: 'en',
          leaveAction,
          leaveState: INITIAL_WAITLIST_FORM_STATE,
        }),
      ),
    );
    expect(cardHtml).not.toContain('data-rr-form-status=""');
    expect((cardHtml.match(/data-rr-form-error-summary=""/g) ?? []).length).toBe(1);
    const detailsHtml = cardHtml.match(/<details[\s\S]*<\/details>/)?.[0] ?? '';
    expect(detailsHtml).not.toContain('data-rr-form-error-summary=""');
  });
});

describe('WaitlistStandPanel wrapper stability (C-03)', () => {
  it('keeps WaitlistStandPanel root wrapper and persistent status/error banners outside conditional offer branch', async () => {
    const messages = await loadMessages('en');
    const commonProps = {
      raceDayId: 10,
      standId: 3,
      standCode: 'finish' as const,
      standKind: 'reserved' as const,
      standName: 'Finish stand',
      slug: 'tokyo-2027-05-30',
      locale: 'en' as const,
      maxTickets: 6,
      waitlistOfferMinutes: 30,
      serverTimeIso: SERVER_NOW,
      viewerState: 'verified' as const,
      viewerIsDemo: false,
      signInBasePath: '/race-days/tokyo-2027-05-30',
      verifyHref: '/verify',
    };
    const offeredHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(WaitlistStandPanel, {
          ...commonProps,
          viewerEntry: makeEntry({
            status: 'offered',
            offeredPriceMinor: 5000,
            offerExpiresAtIso: FUTURE_EXPIRY,
            heldSeats: [{ row: 'A', number: 1, type: 'standard' }],
          }),
        }),
      ),
    );
    const emptyHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(WaitlistStandPanel, { ...commonProps, viewerEntry: null }),
      ),
    );
    expect(offeredHtml).toMatch(/^<div[^>]*data-testid="waitlist-stand-panel"/);
    expect(emptyHtml).toMatch(/^<div[^>]*data-testid="waitlist-stand-panel"/);
    expect((offeredHtml.match(/data-rr-form-status=""/g) ?? []).length).toBe(1);
    expect((emptyHtml.match(/data-rr-form-status=""/g) ?? []).length).toBe(1);
    expect(offeredHtml).toMatch(/^<div data-testid="waitlist-stand-panel"><div[^>]*><div data-rr-form-error-summary=""/);
    expect(emptyHtml).toMatch(/^<div data-testid="waitlist-stand-panel"><div[^>]*><div data-rr-form-error-summary=""/);
    const offeredDetails = offeredHtml.match(/<details[\s\S]*<\/details>/)?.[0] ?? '';
    expect(offeredDetails).not.toContain('data-rr-form-error-summary=""');
  });
});

describe('Waitlist resolved entry refusal states', () => {
  it('renders clear refusal answers for expired, claimed, sales closed, cancelled, and skipped limit', async () => {
    const messages = await loadMessages('en');
    const cases: Array<[WaitlistEntryDetail, string]> = [
      [makeEntry({ status: 'expired' }), 'expired'],
      [makeEntry({ status: 'claimed', orderCode: 'RRTEST1234' }), '/orders/RRTEST1234'],
      [makeEntry({ status: 'cancelled', salesClosed: true }), 'sales for this race day have closed'],
      [makeEntry({ status: 'cancelled', raceDayStatus: 'cancelled' }), 'cancelled'],
      [makeEntry({ status: 'skipped_limit' }), 'daily ticket limit'],
    ];
    for (const [entry, expected] of cases) {
      const html = renderToStaticMarkup(
        createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
          createElement(WaitlistEntryRow, {
            entry, waitlistOfferMinutes: 30, locale: 'en',
          }),
        ),
      );
      expect(html.toLowerCase()).toContain(expected.toLowerCase());
    }
  });
});

describe('waitlist_held seats and admin read-only panel', () => {
  it('marks waitlist_held seats as unavailable and non-selectable in map, list, glyph, and no-JS form', () => {
    const labels = getSeatLabels('en');
    const nodeHtml = renderToStaticMarkup(
      createElement(SeatNode, {
        posKey: 'E9', x: 10, y: 10, angleDeg: 0, state: 'waitlist_held', type: 'standard',
        isActive: true, zoomed: true, isPressing: false, ariaLabel: 'Finish stand, row E, seat 9, standard seat, held for waitlist',
      }),
    );
    expect(nodeHtml).toContain('aria-disabled="true"');
    expect(nodeHtml).not.toContain('aria-pressed');
    expect(nodeHtml).toContain('held for waitlist');

    const glyphHtml = renderToStaticMarkup(createElement(SeatGlyph, { state: 'waitlist_held', type: 'standard' }));
    expect(glyphHtml).toContain('stroke-dasharray="3.2 2"');

    const listHtml = renderToStaticMarkup(
      createElement(SeatList, {
        seats: [{ id: 9, row: 'E', number: 9, block: 2, type: 'standard', state: 'waitlist_held' }],
        selectedIds: new Set<number | string>(), standName: 'Finish stand', locale: 'en', labels,
        activeSeat: { row: 'E', number: 9 },
        onToggleSeat: () => {},
      }),
    );
    expect(listHtml).toContain('aria-disabled="true"');
    expect(listHtml).toContain('held for waitlist');

    const noJsHtml = renderToStaticMarkup(
      createElement(NoJsSeatForm, {
        raceDayId: 10, slug: 'tokyo-2027-05-30', locale: 'en',
        stands: [{ code: 'finish', kind: 'reserved', name: 'Finish stand', description: '180', priceMinor: 5000, currency: 'JPY', covered: true, viewLabel: 'Finish', freeCount: 0, wheelchairFreeCount: 0 }],
        standIdByCode: { finish: 3 },
        activeStand: { code: 'finish', kind: 'reserved', name: 'Finish stand', description: '180', priceMinor: 5000, currency: 'JPY', covered: true, viewLabel: 'Finish', freeCount: 0, wheelchairFreeCount: 0 },
        seats: [{ id: 9, row: 'E', number: 9, block: 2, type: 'standard', state: 'waitlist_held' }],
        labels, holdSeatsAction: async () => {}, holdGeneralAction: async () => {}, basePath: '/race-days/tokyo-2027-05-30',
      }),
    );
    expect(noJsHtml).not.toContain('type="checkbox"');
  });
});

describe('admin read-only panel, no-JS nav, and verifier regressions', () => {
  it('renders AdminRaceDayWaitlistPanel read-only with settings link and WaitlistNoJsStandNav links', async () => {
    const stands: AdminStandPriceRow[] = [{
      standId: 3, code: 'finish', kind: 'reserved', capacity: 180, covered: true,
      priceMinor: 5000, currency: 'JPY', soldCount: 178, heldCount: 2, freeCount: 0,
      waitingCount: 4, offeredCount: 1,
    }];
    const adminHtml = renderToStaticMarkup(
      await AdminRaceDayWaitlistPanel({ stands, offerMinutes: 30, locale: 'en' }),
    );
    expect(adminHtml).toContain('4 waiting');
    expect(adminHtml).toContain('1 offered');
    expect(adminHtml).toContain('/admin/settings#setting-waitlist-offer-minutes');
    expect(adminHtml).not.toContain('<input');
    expect(adminHtml).not.toContain('<form');

    const navHtml = renderToStaticMarkup(
      createElement(WaitlistNoJsStandNav, {
        stands: [{ code: 'finish', kind: 'reserved', name: 'Finish stand', description: '180', priceMinor: 5000, currency: 'JPY', covered: true, viewLabel: 'Finish', freeCount: 0, wheelchairFreeCount: 0 }],
        activeStandCode: 'finish', basePath: '/race-days/tokyo-2027-05-30', locale: 'en',
      }),
    );
    expect(navHtml).toContain('/race-days/tokyo-2027-05-30?stand=finish');
  });

  it('prevents duplicate guest/unverified notices on StandingPicker when waitlistSlot is shown and names the second time zone the way other pages do', async () => {
    const { StandingPicker } = await import('@/ui/seats/standing-picker');
    const labels = getSeatLabels('en');
    const standingHtml = renderToStaticMarkup(
      createElement(StandingPicker, {
        standName: 'Standing area', priceMinor: 1000, currency: 'JPY', freeCount: 0, maxTickets: 6,
        locale: 'en', labels: labels.booking, submitting: false, errorMessage: null, statusMessage: null,
        viewerState: 'guest', verifyHref: '/verify', onHold: () => {},
        waitlistSlot: createElement('div', null, 'WAITLIST_PANEL_MARKER'),
      }),
    );
    expect(standingHtml).toContain('WAITLIST_PANEL_MARKER');
    expect(standingHtml).not.toContain(labels.booking.signInNotice);

    const { getWaitlistLabels } = await import('./labels');
    expect(getWaitlistLabels('ja').offer.viewerTimeLabel).toContain('日本時間');
  });
});
