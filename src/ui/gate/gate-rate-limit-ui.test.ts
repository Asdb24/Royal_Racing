import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import { sendCheckIn } from './check-in-request';
import { pickScanId } from './gate-helpers';
import { GateResultOverlay } from './gate-result-overlay';
import { resolveScanResponseState } from './use-gate-scan';

const mockGetViewer = vi.hoisted(() => vi.fn());
const mockCheckIn = vi.hoisted(() => vi.fn());
const mockGetGateRaceDayStats = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/db/client', () => ({ db: () => ({}) }));
vi.mock('@/modules/identity', () => ({ getViewer: mockGetViewer }));
vi.mock('@/modules/gate', () => ({
  checkIn: mockCheckIn,
  getGateRaceDayStats: mockGetGateRaceDayStats,
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('checkInTicketAction skips stats reload on RATE_LIMITED and preserves scanId', () => {
  it('returns RATE_LIMITED without calling getGateRaceDayStats and keeps scanId', async () => {
    const { checkInTicketAction } = await import('@/app/[locale]/gate/_actions/check-in-actions');
    const prevStats = {
      id: 1, slug: 'tokyo', onDate: '2027-05-30', status: 'on_sale' as const, gateOpen: true,
      venueNameEn: 'Tokyo', venueNameJa: '東京競馬場', venueTimezone: 'Asia/Tokyo',
      admittedCount: 5, totalTicketsCount: 10,
    };
    mockGetViewer.mockResolvedValue({ id: 'staff-1' });
    mockCheckIn.mockResolvedValue({ ok: false, error: 'RATE_LIMITED', retryAfterSeconds: 45 });
    mockGetGateRaceDayStats.mockResolvedValue({ ok: true, value: { ...prevStats, admittedCount: 99 } });

    const fd = new FormData();
    fd.set('raceDayId', '1');
    fd.set('slug', 'tokyo');
    fd.set('gate', 'Main');
    fd.set('code', 'T23456789XY2');
    fd.set('scanId', 'scan-keep-me');

    const res = await checkInTicketAction(
      { status: 'idle', outcome: null, authError: null, stats: prevStats, nextScanId: 'old', lastSubmittedCode: '', lastScanId: '', seq: 1 },
      fd,
    );
    expect(mockGetGateRaceDayStats).not.toHaveBeenCalled();
    expect(res.authError).toBe('RATE_LIMITED');
    expect(res.retryAfterSeconds).toBe(45);
    expect(res.stats).toEqual(prevStats);
    expect(res.nextScanId).toBe('scan-keep-me');
  });
});

describe('sendCheckIn parses Retry-After header fallback and overlay formats wait time in en/ja/vi', () => {
  it('reads Retry-After header on HTTP 429 when body omits retryAfterSeconds', async () => {
    const payload = {
      status: 'error', outcome: null, authError: 'RATE_LIMITED', stats: null,
      nextScanId: 'scan-1', lastSubmittedCode: 'T1', lastScanId: 'scan-1', seq: 1,
    };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(payload), { status: 429, headers: { 'Retry-After': '120' } }));
    const res = await sendCheckIn(
      { raceDayId: 1, slug: 'tokyo', gate: 'Main', code: 'T1', scanId: 'scan-1', locale: 'en' },
      new AbortController(),
    );
    expect(res.retryAfterSeconds).toBe(120);
  });

  it('renders wait time in seconds and minutes across en, ja, and vi', async () => {
    for (const locale of ['en', 'ja', 'vi'] as Locale[]) {
      const messages = await loadMessages(locale);
      const secHtml = renderToStaticMarkup(
        createElement(Provider, { locale, messages, timeZone: 'UTC' },
          createElement(GateResultOverlay, {
            outcome: null, authError: 'RATE_LIMITED', retryAfterSeconds: 35, networkError: null,
            gateName: 'Main', venueTimezone: 'Asia/Tokyo', mode: 'inline', resetHref: '/gate',
            retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
          }),
        ),
      );
      expect(secHtml, `${locale} seconds`).toContain('35');

      const minHtml = renderToStaticMarkup(
        createElement(Provider, { locale, messages, timeZone: 'UTC' },
          createElement(GateResultOverlay, {
            outcome: null, authError: 'RATE_LIMITED', retryAfterSeconds: 125, networkError: null,
            gateName: 'Main', venueTimezone: 'Asia/Tokyo', mode: 'inline', resetHref: '/gate',
            retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
          }),
        ),
      );
      expect(minHtml, `${locale} minutes`).toContain('3');
    }
  });
});

describe('English singular/plural formatting for wait time', () => {
  it('uses singular second/minute for 1 second and 60 seconds', async () => {
    const enMessages = await loadMessages('en');
    const oneSecHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages: enMessages, timeZone: 'UTC' },
        createElement(GateResultOverlay, {
          outcome: null, authError: 'RATE_LIMITED', retryAfterSeconds: 1, networkError: null,
          gateName: 'Main', venueTimezone: 'Asia/Tokyo', mode: 'inline', resetHref: '/gate',
          retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
        }),
      ),
    );
    expect(oneSecHtml).toContain('1 second ');
    expect(oneSecHtml).not.toContain('1 seconds');

    const oneMinHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages: enMessages, timeZone: 'UTC' },
        createElement(GateResultOverlay, {
          outcome: null, authError: 'RATE_LIMITED', retryAfterSeconds: 60, networkError: null,
          gateName: 'Main', venueTimezone: 'Asia/Tokyo', mode: 'inline', resetHref: '/gate',
          retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
        }),
      ),
    );
    expect(oneMinHtml).toContain('1 minute ');
    expect(oneMinHtml).not.toContain('1 minutes');
  });
});

describe('client scanId preservation and REAL_TICKET_FORBIDDEN message', () => {
  it('preserves scanId for same ticket on RATE_LIMITED and issues fresh scanId for another ticket', () => {
    const resolved = resolveScanResponseState(
      {
        status: 'error', outcome: null, authError: 'RATE_LIMITED', retryAfterSeconds: 30,
        stats: null, nextScanId: 'server-new-id', lastSubmittedCode: 'T23456789XY2', lastScanId: 'scan-orig', seq: 2,
      },
      'T23456789XY2',
      'scan-orig',
    );
    expect(resolved.code).toBe('T23456789XY2');
    expect(resolved.unanswered).toEqual({ code: 'T23456789XY2', scanId: 'scan-orig' });
    expect(pickScanId('T23456789XY2', resolved.scanIdOverride!, resolved.unanswered)).toBe('scan-orig');
    expect(pickScanId('T99999999ABC', resolved.scanIdOverride!, resolved.unanswered)).toBe(resolved.scanIdOverride);
    expect(resolved.scanIdOverride).not.toBe('scan-orig');
  });

  it('renders REAL_TICKET_FORBIDDEN message in en, ja, and vi', async () => {
    for (const locale of ['en', 'ja', 'vi'] as Locale[]) {
      const messages = await loadMessages(locale);
      const html = renderToStaticMarkup(
        createElement(Provider, { locale, messages, timeZone: 'UTC' },
          createElement(GateResultOverlay, {
            outcome: null, authError: 'REAL_TICKET_FORBIDDEN', networkError: null,
            gateName: 'Main', venueTimezone: 'Asia/Tokyo', mode: 'inline', resetHref: '/gate',
            retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
          }),
        ),
      );
      expect(html, locale).toContain(messages.gate.result.authError.REAL_TICKET_FORBIDDEN);
    }
  });
});
