import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { AdminRaceDayDetail } from '@/modules/admin';
import type { PackageAdminRow } from '@/modules/packages';
import { AdminPackageList } from '@/ui/admin/packages/package-list';
import { RaceDaySchedulePanel } from '@/ui/admin/race-day-schedule-panel';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/admin/_actions/race-day-schedule-action', () => ({
  updateRaceDayScheduleAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const SAMPLE_DAY: AdminRaceDayDetail = {
  id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00Z'),
  timeEstimated: false, status: 'on_sale', dateStatus: 'confirmed', version: 2, gateOpen: false,
  finishBlockedBeforeStart: true,
  refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  currentDefaultRefundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  salesCloseMinutes: 60, venueId: 1, venueSlug: 'tokyo', venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場',
  country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', currency: 'JPY', activeOrderCount: 2, totalOrderCount: 2,
  stands: [], races: [], allowedTransitions: ['closed'], onSaleBlockReasons: [],
};

async function testDemoAdminReadOnlySchedule() {
  const messages = await loadMessages('en');
  const html = renderToStaticMarkup(
    createElement(
      Provider,
      { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
      createElement(RaceDaySchedulePanel, { day: SAMPLE_DAY, soldTicketCount: 3, isDemoAdmin: true, locale: 'en' }),
    ),
  );
  expect(html).toContain('turned off in demo mode');
  expect(html).not.toContain('<form');
  expect(html).toContain('Confirmed');
}

async function testSoldTicketWarningForRealAdmin() {
  const messages = await loadMessages('en');
  const html = renderToStaticMarkup(
    createElement(
      Provider,
      { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
      createElement(RaceDaySchedulePanel, { day: SAMPLE_DAY, soldTicketCount: 4, isDemoAdmin: false, locale: 'en' }),
    ),
  );
  expect(html).toContain('<form');
  expect(html).toContain('4 active tickets are already sold');
  expect(html).toContain('name="acknowledgeSoldTickets"');
}

async function testAdminPackageListLabels() {
  const messages = await loadMessages('en');
  const pkgs: PackageAdminRow[] = [
    {
      id: 1, slug: 'real-pkg', venueId: 1, venueSlug: 'tokyo', venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場',
      nameEn: 'Real Bundle', nameJa: '本番', nameVi: 'Gói thật', descriptionEn: '', descriptionJa: '', descriptionVi: '',
      status: 'on_sale', discountBps: 1500, version: 1, currency: 'JPY', isDemo: false, dayCount: 2, createdAt: new Date(),
    },
    {
      id: 2, slug: 'demo-pkg', venueId: 1, venueSlug: 'tokyo', venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場',
      nameEn: 'Demo Bundle', nameJa: 'デモ', nameVi: 'Gói demo', descriptionEn: '', descriptionJa: '', descriptionVi: '',
      status: 'draft', discountBps: 1000, version: 1, currency: 'JPY', isDemo: true, dayCount: 0, createdAt: new Date(),
    },
  ];
  const html = renderToStaticMarkup(
    createElement(
      Provider,
      { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
      createElement(AdminPackageList, { packages: pkgs, isDemoAdmin: true, locale: 'en' }),
    ),
  );
  expect(html).toContain('Real (view-only)');
  expect(html).toContain('Demo bundle');
  expect(html).toContain('aria-label="View Real Bundle"');
  expect(html).toContain('aria-label="Manage Demo Bundle"');
}

describe('admin p7e UI demo restrictions and warnings', () => {
  it('shows read-only values without a form for demo admin on race day schedule', testDemoAdminReadOnlySchedule);
  it('shows sold-ticket warning and acknowledge checkbox for real admin when tickets are sold', testSoldTicketWarningForRealAdmin);
  it('labels real bundles view-only and demo bundles manageable for demo admins', testAdminPackageListLabels);
});
