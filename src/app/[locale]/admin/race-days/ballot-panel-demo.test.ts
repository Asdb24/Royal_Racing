import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { AdminRaceDayDetail } from '@/modules/admin';
import { RaceDayBallotPanel } from '@/ui/admin/race-day-ballot-panel';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [k: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/admin/_actions/ballot-actions', () => ({
  createLotteryAction: vi.fn(),
  drawLotteryAction: vi.fn(),
}));

function loadMessages(locale: 'en' | 'ja' | 'vi') {
  const read = (group: string) =>
    JSON.parse(readFileSync(path.resolve(process.cwd(), `messages/${locale}/${group}.json`), 'utf8'));
  return { ...read('common'), ...read('ballot'), ...read('admin') };
}

const MESSAGES = { en: loadMessages('en'), ja: loadMessages('ja'), vi: loadMessages('vi') };

function renderLocale(locale: 'en' | 'ja' | 'vi', node: ReactNode): string {
  const IntlProvider = NextIntlClientProvider as ComponentType<
    Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
  >;
  return renderToStaticMarkup(
    createElement(IntlProvider, { locale, messages: MESSAGES[locale], timeZone: 'UTC' }, node),
  );
}

const BASE_DAY: AdminRaceDayDetail = {
  id: 7,
  slug: 'tokyo-2027-05-30',
  venueId: 1,
  venueSlug: 'tokyo',
  venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場',
  country: 'JP',
  region: 'Tokyo',
  timezone: 'Asia/Tokyo',
  currency: 'JPY',
  onDate: '2027-05-30',
  firstRaceAt: new Date('2027-05-30T06:40:00Z'),
  timeEstimated: false,
  status: 'on_sale',
  dateStatus: 'confirmed',
  gateOpen: false,
  finishBlockedBeforeStart: true,
  version: 1,
  salesCloseMinutes: 60,
  refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  currentDefaultRefundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  activeOrderCount: 0,
  totalOrderCount: 0,
  races: [],
  allowedTransitions: ['closed'],
  onSaleBlockReasons: [],
  stands: [
    {
      standId: 1,
      code: 'finish',
      kind: 'reserved',
      capacity: 180,
      covered: true,
      priceMinor: 8000,
      currency: 'JPY',
      soldCount: 0,
      heldCount: 0,
      freeCount: 180,
      waitingCount: 0,
      offeredCount: 0,
    },
  ],
};

describe('RaceDayBallotPanel demo admin create guard', () => {
  it('shows explanation sentence and hides create form when viewerIsDemo is true and lottery is null', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const expected = MESSAGES[locale].ballot.admin.createDemoBlocked;
      const html = renderLocale(
        locale,
        createElement(RaceDayBallotPanel, {
          day: BASE_DAY,
          lottery: null,
          demoBlocked: false,
          viewerIsDemo: true,
          defaultClaimHours: 48,
          now: new Date('2027-05-01T00:00:00Z'),
          locale,
        }),
      );
      expect(html).toContain(expected);
      expect(html).not.toContain('name="registrationOpensAt"');
      expect(html).not.toContain('name="registrationClosesAt"');
    }
  });

  it('still renders create form for real admin when lottery is null and preconditions pass', () => {
    const html = renderLocale(
      'en',
      createElement(RaceDayBallotPanel, {
        day: BASE_DAY,
        lottery: null,
        demoBlocked: false,
        viewerIsDemo: false,
        defaultClaimHours: 48,
        now: new Date('2027-05-01T00:00:00Z'),
        locale: 'en',
      }),
    );
    expect(html).not.toContain(MESSAGES.en.ballot.admin.createDemoBlocked);
    expect(html).toContain('name="registrationOpensAt"');
    expect(html).toContain('name="registrationClosesAt"');
  });
});
