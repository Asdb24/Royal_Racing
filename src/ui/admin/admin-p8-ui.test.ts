import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { loadMessages } from '@/i18n/messages';
import type { AdminOrderSummary, AdminRaceDayDetail, AdminRaceDaySummary, AuditLogItem } from '@/modules/admin';
import type { AdminResaleListing } from '@/modules/resale';
import enAdmin from '../../../messages/en/admin.json';
import { AuditList } from './audit-list';
import { OrdersList } from './orders-list';
import { RaceDayGatePanel } from './race-day-gate-panel';
import { RaceDayStatusPanel } from './race-day-status-panel';
import { RaceDaysList } from './race-days-list';
import { StandPricesForm } from './stand-prices-form';
import { AdminResaleList } from './resale/admin-resale-list';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/admin/_actions/race-day-status-action', () => ({
  changeRaceDayStatusAction: vi.fn(),
}));
vi.mock('@/app/[locale]/admin/_actions/race-day-gate-action', () => ({ toggleRaceDayGateAction: vi.fn() }));
vi.mock('@/app/[locale]/admin/_actions/stand-prices-action', () => ({ updateStandPricesAction: vi.fn() }));
let mockPending = false;

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useActionState: (_fn: unknown, init: unknown) => [init ?? INITIAL_ADMIN_ACTION_STATE, vi.fn(), mockPending],
  };
});

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

async function renderEn(node: ReactNode): Promise<string> {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, node));
}

function makeRaceDay(overrides?: Partial<AdminRaceDayDetail>): AdminRaceDayDetail {
  const policy = { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 };
  return {
    id: 1,
    slug: 'tokyo-2027-05-30',
    onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T06:00:00Z'),
    timeEstimated: false,
    status: 'on_sale',
    dateStatus: 'confirmed',
    version: 1,
    gateOpen: false,
    finishBlockedBeforeStart: true,
    refundPolicy: policy,
    currentDefaultRefundPolicy: policy,
    salesCloseMinutes: 60,
    venueId: 1,
    venueSlug: 'tokyo',
    venueNameEn: 'Tokyo Racecourse',
    venueNameJa: '東京競馬場',
    country: 'JP',
    region: 'Tokyo',
    timezone: 'Asia/Tokyo',
    currency: 'JPY',
    activeOrderCount: 1,
    totalOrderCount: 1,
    stands: [],
    races: [],
    allowedTransitions: ['closed', 'finished'],
    onSaleBlockReasons: [],
    ...overrides,
  };
}

describe('RaceDayStatusPanel demo blocked (Item 2 / X6)', () => {
  it('shows statusDemoBlockedNote before transitions, disables submits, and replaces Finish details', async () => {
    const html = await renderEn(createElement(RaceDayStatusPanel, { day: makeRaceDay(), cancelDemoBlocked: true }));
    const noteText = enAdmin.admin.raceDayDetail.statusDemoBlockedNote;
    const noteIdx = html.indexOf('id="race-day-status-demo-blocked"');
    const gridIdx = html.indexOf('min-[768px]:grid-cols-2');

    expect(html).toContain(noteText);
    expect(noteIdx).toBeGreaterThan(-1);
    expect(gridIdx).toBeGreaterThan(noteIdx);
    expect(html).not.toContain('<details');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*aria-describedby="race-day-status-demo-blocked"/);
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*aria-describedby="race-day-finish-blocker race-day-status-demo-blocked"/);
  });

  it('disables the gate and the prices with a reason, and says nothing on other days', async () => {
    const stand = { standId: 1, code: 'main', kind: 'reserved', covered: true, capacity: 180, priceMinor: 5000, soldCount: 0, heldCount: 0, freeCount: 180 };
    const day = makeRaceDay({ stands: [stand] as AdminRaceDayDetail['stands'] });
    const { gateDemoBlockedNote, pricesDemoBlockedNote, savePrices } = enAdmin.admin.raceDayDetail;
    const render = (demoBlocked: boolean) => Promise.all([
      renderEn(createElement(RaceDayGatePanel, { day, demoBlocked })),
      renderEn(createElement(StandPricesForm, { day, demoBlocked })),
    ]);

    const [gate, prices] = await render(true);
    expect(gate).toContain(gateDemoBlockedNote);
    expect(gate).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*aria-describedby="race-day-gate-demo-blocked"/);
    expect(prices).toContain(pricesDemoBlockedNote);
    expect(prices).not.toContain(savePrices);

    const [openGate, openPrices] = await render(false);
    expect(openGate).not.toContain(gateDemoBlockedNote);
    expect(openGate).not.toContain('disabled=""');
    expect(openPrices).not.toContain(pricesDemoBlockedNote);
    expect(openPrices).toContain(savePrices);
  });

  it('keeps transitions enabled and Finish details interactive when cancelDemoBlocked is false', async () => {
    const html = await renderEn(createElement(RaceDayStatusPanel, { day: makeRaceDay(), cancelDemoBlocked: false }));

    expect(html).not.toContain('id="race-day-status-demo-blocked"');
    expect(html).not.toContain(enAdmin.admin.raceDayDetail.statusDemoBlockedNote);
    expect(html).toContain('<details');
    expect(html).not.toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it('forwards isPending to transition submit buttons with aria-disabled and aria-busy', async () => {
    mockPending = true;
    try {
      const html = await renderEn(createElement(RaceDayStatusPanel, { day: makeRaceDay(), cancelDemoBlocked: false }));
      expect(html).toContain('aria-disabled="true"');
      expect(html).toContain('aria-busy="true"');
    } finally {
      mockPending = false;
    }
  });
});

const SAMPLE_ORDER: AdminOrderSummary = {
  id: 1,
  code: 'RR-ORD-1001',
  status: 'paid',
  currency: 'USD',
  totalMinor: 12000,
  createdAt: new Date('2027-05-01T10:00:00Z'),
  buyerName: 'Alice Example',
  buyerEmail: 'alice@example.com',
  raceDayId: 1,
  raceDaySlug: 'tokyo-2027-05-30',
  onDate: '2027-05-30',
  venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場',
  ticketCount: 2,
  refundCount: 0,
};

const SAMPLE_RACE_DAY: AdminRaceDaySummary = {
  id: 1,
  slug: 'tokyo-2027-05-30',
  onDate: '2027-05-30',
  firstRaceAt: new Date('2027-05-30T06:00:00Z'),
  timeEstimated: false,
  status: 'on_sale',
  dateStatus: 'confirmed',
  venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場',
  country: 'JP',
  timezone: 'Asia/Tokyo',
  currency: 'JPY',
  featuredRaceNameEn: 'Tokyo Derby',
  featuredRaceNameJa: '東京ダービー',
  raceCount: 12,
  pricedStandCount: 4,
  totalCapacity: 405,
  soldCount: 100,
  heldCount: 5,
  freeCount: 300,
};

const SAMPLE_LISTING: AdminResaleListing = {
  id: 42,
  raceDayId: 1,
  raceDaySlug: 'tokyo-2027-05-30',
  onDate: '2027-05-30',
  standCode: 'main',
  seatLabel: 'A-12',
  status: 'listed',
  currency: 'USD',
  askPriceMinor: 5000,
  originalPriceMinor: 6000,
  sellerOrderCode: 'RR-ORD-1001',
  sellerEmail: 'seller@example.com',
  buyerOrderCode: null,
  isDemo: false,
  listedAt: new Date('2027-05-10T10:00:00Z'),
  holdExpiresAt: null,
  soldAt: null,
  resolvedAt: null,
  demoProtected: false,
};

describe('Admin lists responsive fr grids (Item 3 / X8)', () => {
  it('uses pure fr grid columns without fixed rem tracks in OrdersList, RaceDaysList, and AdminResaleList', async () => {
    const ordersHtml = await renderEn(createElement(OrdersList, { items: [SAMPLE_ORDER] }));
    const raceDaysHtml = await renderEn(createElement(RaceDaysList, { items: [SAMPLE_RACE_DAY] }));
    const resaleHtml = await renderEn(createElement(AdminResaleList, { items: [SAMPLE_LISTING] }));

    for (const html of [ordersHtml, raceDaysHtml, resaleHtml]) {
      expect(html).not.toMatch(/grid-cols-\[[^\]]*rem[^\]]*\]/);
    }
    expect(raceDaysHtml).not.toContain('min-[900px]:grid');
    expect(raceDaysHtml).not.toContain('min-[900px]:sr-only');
    expect(raceDaysHtml).toContain('min-[1200px]:grid-cols-');
    expect(raceDaysHtml).toContain('min-[1200px]:px-3');
    expect(resaleHtml).toContain('min-[1200px]:col-span-full');
    expect(resaleHtml).toContain('min-[1200px]:px-3');
    expect(resaleHtml).toContain(`aria-label="${enAdmin.admin.resale.cancelLink} #42"`);
    expect(resaleHtml).not.toContain('<span>Dates</span>');
  });
});

const SAMPLE_AUDIT_ITEMS: AuditLogItem[] = [
  {
    id: 1,
    actorId: 'u1',
    actorName: 'Admin One',
    action: 'lottery.draw',
    entity: 'lottery',
    entityId: '10',
    before: null,
    after: { winnerCount: 2 },
    createdAt: new Date('2027-05-10T10:00:00Z'),
  },
  {
    id: 2,
    actorId: 'u1',
    actorName: 'Admin One',
    action: 'package.status',
    entity: 'package',
    entityId: '3',
    before: { status: 'draft' },
    after: { status: 'on_sale' },
    createdAt: new Date('2027-05-10T11:00:00Z'),
  },
  {
    id: 3,
    actorId: 'u1',
    actorName: 'Admin One',
    action: 'race_day.schedule',
    entity: 'race_day',
    entityId: '1',
    before: { timeEstimated: true },
    after: { timeEstimated: false },
    createdAt: new Date('2027-05-10T12:00:00Z'),
  },
];

describe('AuditList entity and action localization (Critic 2 P1-2)', () => {
  it('localizes lottery, package, and race_day.schedule entries without raw action keys', async () => {
    const html = await renderEn(createElement(AuditList, { items: SAMPLE_AUDIT_ITEMS }));

    expect(html).toContain(`${enAdmin.admin.audit.entities.lottery} #10`);
    expect(html).toContain(enAdmin.admin.audit.actions.lottery_draw);
    expect(html).toContain(`${enAdmin.admin.audit.entities.package} #3`);
    expect(html).toContain(enAdmin.admin.audit.actions.package_status);
    expect(html).toContain(enAdmin.admin.audit.actions.race_day_schedule);

    for (const raw of ['lottery.draw', 'package.status', 'race_day.schedule']) {
      expect(html).not.toContain(raw);
    }
    expect(html).not.toContain('Target: </span>lottery #10');
    expect(html).not.toContain('Target: </span>package #3');
  });
});
