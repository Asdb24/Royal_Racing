import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { CheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';
import { loadMessages } from '@/i18n/messages';
import { CheckoutForm } from './checkout-form';
import {
  formatHoldDeadline,
  HoldCountdown,
} from './hold-countdown';
import { startCountdownTicker, type CountdownHost } from '@/ui/countdown-ticker';
import { SectionReviewPay } from './section-review-pay';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

vi.mock('@/app/[locale]/checkout/[code]/actions', () => ({
  submitCheckoutAction: vi.fn(),
  extendHoldAction: vi.fn(),
}));

vi.mock('./use-checkout-hold-sync', () => ({
  useCheckoutHoldSync: vi.fn(),
}));

function makeCheckoutData(): CheckoutPageData {
  return {
    order: {
      id: 7,
      code: 'RRTEST0007',
      status: 'pending',
      currency: 'JPY',
      totalMinor: 5000,
      taxRateBps: 1000,
      expiresAt: new Date('2027-05-30T15:15:00Z'),
      extensionsUsed: 0,
      resaleListingId: null,
      billing: null,
      raceDay: {
        id: 1,
        slug: 'tokyo-2027-05-30',
        onDate: '2027-05-30',
        firstRaceAt: new Date('2027-05-30T06:00:00Z'),
        venueNameEn: 'Tokyo Racecourse',
        venueNameJa: '東京競馬場',
        venueTimezone: 'Asia/Tokyo',
      },
      items: [{ orderItemId: 1, seatId: 1, standCode: 'main', standKind: 'reserved', row: 'A', number: 1, priceMinor: 5000 }],
      addOns: [],
    },
    raceNameEn: 'Tokyo Yushun',
    raceNameJa: '東京優駿',
    raceDayStatus: 'on_sale',
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    nowIso: '2027-05-30T15:05:00Z',
    holdMinutes: 10,
    maxExtensions: 2,
    gateways: ['simulator'],
    addOnOptions: [],
    hasDeclinedAttempt: false,
  } as unknown as CheckoutPageData;
}

function createFakeHoldHost(initialHidden = false) {
  let hidden = initialHidden;
  let nextId = 1;
  const intervals = new Map<number, () => void>();
  const visListeners = new Set<() => void>();
  const focusListeners = new Set<() => void>();

  const host: CountdownHost = {
    setTimeout: (cb) => { cb(); return 0; },
    clearTimeout: () => undefined,
    isHidden: () => hidden,
    setInterval: (cb) => {
      const id = nextId++;
      intervals.set(id, cb);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    },
    onVisibilityChange: (cb) => {
      visListeners.add(cb);
      return () => visListeners.delete(cb);
    },
    onFocus: (cb) => {
      focusListeners.add(cb);
      return () => focusListeners.delete(cb);
    },
    onPageShow: () => () => undefined,
  };

  return {
    host,
    activeIntervals: () => intervals.size,
    fireInterval: () => {
      for (const cb of [...intervals.values()]) cb();
    },
    setHidden: (value: boolean) => {
      hidden = value;
      for (const cb of [...visListeners]) cb();
    },
    fireFocus: () => {
      for (const cb of [...focusListeners]) cb();
    },
  };
}

describe('CheckoutForm unconditional error summary live region (C-08)', () => {
  it('mounts role="alert" and data-rr-form-error-summary even with no errors', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(CheckoutForm, { data: makeCheckoutData(), locale: 'en' }),
      ),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-rr-form-error-summary=""');
  });
});

describe('Checkout submit buttons keep focusable aria-busy state (C-04)', () => {
  it('renders SectionReviewPay submit button with aria-disabled and aria-busy when pending', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(SectionReviewPay, {
          gateways: ['simulator'],
          selectedGateway: 'simulator',
          onGatewayChange: vi.fn(),
          orderCode: 'RRTEST0007',
          totalMinor: 5000,
          currency: 'JPY',
          locale: 'en',
          isPending: true,
          holdExpired: false,
          raceDaySlug: 'tokyo-2027-05-30',
        }),
      ),
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toMatch(/<button[^>]*\sdisabled=""/);
    expect(html).toContain(messages.checkout.submitPending);
  });
});

describe('HoldCountdown timezone crossings and layout stability (C-11, C-20, C-28, C-30)', () => {
  it('formats midnight crossings with short date and readable timezone abbreviations', () => {
    const enCrossing = formatHoldDeadline('2027-05-30T15:15:00Z', 'Asia/Tokyo', 'en');
    expect(enCrossing.venueTime).toBe('00:15 JST');
    expect(enCrossing.viewerTime).toBe('11:15, May 30 EDT');

    const jaCrossing = formatHoldDeadline('2027-05-30T15:15:00Z', 'America/New_York', 'ja');
    expect(jaCrossing.venueTime).toBe('11:15 EDT');
    expect(jaCrossing.viewerTime).toBe('00:15, 5/31');
  });

  it('uses constant border-2, puts urgent warning after extend button, and renders viewerTimeLabel with short date in SSR', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(HoldCountdown, {
          orderId: 7,
          orderCode: 'RRTEST0007',
          locale: 'en',
          expiresAtIso: '2027-05-30T15:15:00Z',
          renderedAtIso: '2027-05-30T15:05:00Z',
          extensionsUsed: 0,
          maxExtensions: 2,
          holdMinutes: 10,
          timezone: 'Asia/Tokyo',
          onExpiredChange: vi.fn(),
        }),
      ),
    );
    expect(html).toMatch(/class="rounded-\[6px\] border-2 bg-surface p-4 border-ink"/);
    expect(html).toContain('00:15 JST');
    expect(html).toContain('11:15, May 30 EDT');

    const urgentHtml = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(HoldCountdown, {
          orderId: 7,
          orderCode: 'RRTEST0007',
          locale: 'en',
          expiresAtIso: '2027-05-30T15:15:00Z',
          renderedAtIso: '2027-05-30T15:14:00Z',
          extensionsUsed: 0,
          maxExtensions: 2,
          holdMinutes: 10,
          timezone: 'Asia/Tokyo',
          onExpiredChange: vi.fn(),
        }),
      ),
    );
    expect(urgentHtml).toMatch(/class="rounded-\[6px\] border-2 bg-surface p-4 border-finish"/);
    expect(urgentHtml.indexOf('Add 10 more minutes')).toBeLessThan(
      urgentHtml.indexOf(messages.checkout.holdExpiringSoon),
    );
  });
});

describe('HoldCountdown ticker lifecycle (C-20, C-28)', () => {
  it('skips ticks while hidden, resyncs on visibilitychange and focus, and stops at zero', () => {
    let remaining = 4;
    const fake = createFakeHoldHost(false);
    const ticks: number[] = [];
    const stop = startCountdownTicker(() => remaining, (s) => ticks.push(s), fake.host);

    expect(ticks).toEqual([4]);
    expect(fake.activeIntervals()).toBe(1);

    fake.setHidden(true);
    remaining = 2;
    fake.fireInterval();
    expect(ticks).toEqual([4]);

    fake.setHidden(false);
    expect(ticks).toEqual([4, 2]);

    remaining = 1;
    fake.fireFocus();
    expect(ticks).toEqual([4, 2, 1]);

    remaining = 0;
    fake.fireInterval();
    expect(ticks).toEqual([4, 2, 1, 0]);
    expect(fake.activeIntervals()).toBe(0);
    stop();
  });

  it('does not start an interval when initially expired', () => {
    const fake = createFakeHoldHost(false);
    const ticks: number[] = [];
    const stop = startCountdownTicker(() => 0, (s) => ticks.push(s), fake.host);
    expect(ticks).toEqual([0]);
    expect(fake.activeIntervals()).toBe(0);
    stop();
  });
});
