import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { CheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';
import { loadMessages } from '@/i18n/messages';
import { CheckoutSummary } from './checkout-summary';
import { SectionReviewPay } from './section-review-pay';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

vi.mock('@/i18n/navigation', () => ({
  Link: (props: Record<string, unknown>) => createElement('a', props),
}));

vi.mock('./hold-countdown', () => ({
  HoldCountdown: () => createElement('div', { 'data-testid': 'hold-countdown' }),
}));

function makeCheckoutData(): CheckoutPageData {
  return {
    order: {
      id: 1,
      code: 'RRDEMO0001',
      status: 'pending',
      currency: 'USD',
      totalMinor: 15000,
      taxRateBps: 600,
      expiresAt: new Date('2027-05-01T14:00:00Z'),
      extensions: 0,
      raceDay: {
        id: 1,
        slug: 'churchill-downs-2027-05-01',
        onDate: '2027-05-01',
        firstRaceAt: new Date('2027-05-01T14:30:00Z'),
        venueNameEn: 'Churchill Downs',
        venueNameJa: null,
        venueTimezone: 'America/Kentucky/Louisville',
      },
      items: [{ orderItemId: 1, seatId: 1, standCode: 'main', standKind: 'reserved', row: 'E', number: 9, priceMinor: 15000 }],
      addOns: [],
    },
    raceNameEn: 'Kentucky Derby',
    raceNameJa: null,
    nowIso: '2027-05-01T13:50:00Z',
    maxExtensions: 2,
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    addOnOptions: [],
    availableGateways: ['simulator'],
  } as unknown as CheckoutPageData;
}

describe('checkout says it is a demo once, right before the Pay button', () => {
  it.each(['en', 'ja', 'vi'] as const)(
    'renders demoBannerBody once in SectionReviewPay and zero times in page header or CheckoutSummary (%s)',
    async (locale) => {
      const messages = await loadMessages(locale);
      const summaryHtml = renderToStaticMarkup(
        createElement(
          Provider,
          { locale, messages, timeZone: 'America/New_York' },
          createElement(CheckoutSummary, {
            data: makeCheckoutData(),
            locale,
            seatsSubtotalMinor: 15000,
            addOnsCount: 0,
            addOnsSubtotalMinor: 0,
            totalMinor: 15000,
            onExpiredChange: vi.fn(),
          }),
        ),
      );
      const reviewHtml = renderToStaticMarkup(
        createElement(
          Provider,
          { locale, messages, timeZone: 'America/New_York' },
          createElement(SectionReviewPay, {
            gateways: ['simulator'],
            selectedGateway: 'simulator',
            onGatewayChange: vi.fn(),
            orderCode: 'RRDEMO0001',
            totalMinor: 15000,
            currency: 'USD',
            locale,
            isPending: false,
            holdExpired: false,
            raceDaySlug: 'churchill-downs-2027-05-01',
          }),
        ),
      );
      const pageSrc = readFileSync(
        path.resolve(process.cwd(), 'src/app/[locale]/checkout/[code]/page.tsx'),
        'utf8',
      );

      expect(pageSrc).not.toContain('demoBannerBody');
      expect(pageSrc).not.toContain('demoBannerTitle');
      expect(summaryHtml).not.toContain(messages.checkout.demoBannerBody);

      const reviewHits = reviewHtml.split(messages.checkout.demoBannerBody).length - 1;
      expect(reviewHits).toBe(1);
      expect(reviewHtml.indexOf(messages.checkout.demoBannerBody)).toBeLessThan(
        reviewHtml.indexOf('checkout-pay-button'),
      );
    },
  );
});
