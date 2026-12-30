import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import type {
  PackageDetail,
  PackageSeatState,
  PackageSummary,
  RaceDayPackageBanner,
} from '@/modules/packages';
import { pruneUnavailableSeatIds } from '@/ui/packages/package-booking-workspace';
import { PackageDaysList } from '@/ui/packages/package-days-list';
import { PackageList } from '@/ui/packages/package-list';
import { PackageSeatGrid } from '@/ui/packages/package-seat-grid';
import { PackageStandPicker } from '@/ui/packages/package-stand-picker';
import { RaceDayBundleBanner } from '@/ui/packages/race-day-bundle-banner';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/packages/form-actions', () => ({
  holdPackageSeatsFormAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const DETAIL: PackageDetail = {
  id: 1,
  slug: 'spring-double',
  venueId: 1,
  venueSlug: 'tokyo',
  venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場',
  venueTimezone: 'Asia/Tokyo',
  nameEn: 'Spring Double',
  nameJa: '春の2日間パック',
  nameVi: 'Gói mùa xuân 2 ngày',
  descriptionEn: '',
  descriptionJa: '',
  descriptionVi: '',
  status: 'on_sale',
  discountBps: 1_500,
  version: 1,
  currency: 'JPY',
  isDemo: false,
  days: [
    {
      raceDayId: 101,
      slug: 'tokyo-d1',
      onDate: '2027-06-05',
      firstRaceAt: new Date('2027-06-05T01:10:00Z'),
      timeEstimated: false,
      status: 'on_sale',
      dateStatus: 'confirmed',
      dayOrder: 1,
      featuredRaceNameEn: 'Yasuda Kinen',
      featuredRaceNameJa: '安田記念',
    },
  ],
  stands: [
    {
      standId: 10,
      code: 'finish',
      capacity: 40,
      covered: true,
      currency: 'JPY',
      totalOriginalMinor: 20_000,
      totalDiscountedMinor: 17_000,
      perDay: [{ raceDayId: 101, originalPriceMinor: 10_000, discountedPriceMinor: 8_500 }],
    },
  ],
};

const SEAT_FREE: PackageSeatState = {
  seatId: 1,
  block: 1,
  row: 'A',
  number: 1,
  type: 'standard',
  state: 'free',
  blockedRaceDayIds: [],
  heldByViewerRaceDayIds: [],
};

const SEAT_HELD: PackageSeatState = {
  ...SEAT_FREE,
  seatId: 2,
  number: 2,
  state: 'held_by_you',
};

const SEAT_TAKEN: PackageSeatState = {
  ...SEAT_FREE,
  seatId: 3,
  number: 3,
  state: 'unavailable',
  blockedRaceDayIds: [101],
};

async function renderLocale(locale: Locale, node: ReactNode): Promise<string> {
  const messages = await loadMessages(locale);
  return renderToStaticMarkup(
    createElement(Provider, { locale, messages, timeZone: 'Asia/Tokyo' }, node),
  );
}

describe('packages sr-only spacing (C-05)', () => {
  it('separates visible label and sr-only text with whitespace in list, banner, and days list', async () => {
    const summary: PackageSummary = {
      id: 1,
      slug: 'spring-double',
      venueId: 1,
      venueSlug: 'tokyo',
      venueNameEn: 'Tokyo Racecourse',
      venueNameJa: '東京競馬場',
      nameEn: 'Spring Double',
      nameJa: '春の2日間パック',
      nameVi: 'Gói mùa xuân 2 ngày',
      status: 'on_sale',
      discountBps: 1_500,
      currency: 'JPY',
      dayCount: 2,
      firstDate: '2027-06-05',
      lastDate: '2027-06-06',
      minPriceMinor: 17_000,
      isDemo: false,
    };
    const banner: RaceDayPackageBanner = {
      id: 1,
      slug: 'spring-double',
      nameEn: 'Spring Double',
      nameJa: '春の2日間パック',
      nameVi: 'Gói mùa xuân 2 ngày',
      discountBps: 1_500,
      currency: 'JPY',
      days: DETAIL.days,
      minOriginalMinor: 20_000,
      minDiscountedMinor: 17_000,
      maxSavingsMinor: 3_000,
    };

    const listHtml = await renderLocale('en', createElement(PackageList, { packages: [summary], locale: 'en' }));
    expect(listHtml).toContain('View bundle <span class="sr-only">');

    const bannerHtml = await renderLocale('en', createElement(RaceDayBundleBanner, { bundles: [banner], locale: 'en' }));
    expect(bannerHtml).toContain('View bundle <span class="sr-only">');

    const daysHtml = await renderLocale('en', createElement(PackageDaysList, { detail: DETAIL, locale: 'en' }));
    expect(daysHtml).toContain('aria-label="Book this day only ');
    expect(daysHtml).toContain('min-[900px]:grid-cols-[minmax(0,0.5fr)_minmax(0,1.5fr)_minmax(0,1.1fr)]');
    expect(daysHtml).not.toContain('96px_minmax(0,1fr)_auto');
  });
});

describe('PackageDaysList dual timezone (C-10)', () => {
  it('shows venue time and viewer timezone label for en and vi, and omits redundant label for ja on Tokyo time', async () => {
    const enHtml = await renderLocale('en', createElement(PackageDaysList, { detail: DETAIL, locale: 'en' }));
    expect(enHtml).toContain('JST');
    expect(enHtml).toContain('New York time:');

    const viHtml = await renderLocale('vi', createElement(PackageDaysList, { detail: DETAIL, locale: 'vi' }));
    expect(viHtml).toContain('JST');
    expect(viHtml).toContain('Giờ Việt Nam:');

    const nyDetail: PackageDetail = { ...DETAIL, venueTimezone: 'America/New_York' };
    const jaHtml = await renderLocale('ja', createElement(PackageDaysList, { detail: nyDetail, locale: 'ja' }));
    expect(jaHtml).toContain('EDT');
    expect(jaHtml).toContain('日本時間：');
  });
});

describe('reduced motion tokens and classes (C-17)', () => {
  it('sets --motion-fast to 0.01ms under reduced motion and motion-off in CSS', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'app', 'styles', 'reduced-motion.css'), 'utf8');
    expect(css).toContain('--motion-fast: 0.01ms;');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*--motion-fast:\s*0\.01ms;/);
    expect(css).toMatch(/html\[data-motion='off'\]\s*\{[\s\S]*--motion-fast:\s*0\.01ms;/);
  });

  it('adds motion-reduce:transition-none to PackageSeatGrid label and PackageStandPicker link', async () => {
    const gridHtml = await renderLocale(
      'en',
      createElement(PackageSeatGrid, {
        seats: [SEAT_FREE],
        selectedIds: new Set<number>(),
        days: DETAIL.days,
        locale: 'en',
        disabled: false,
        onToggleSeat: vi.fn(),
      }),
    );
    expect(gridHtml).toContain('motion-reduce:transition-none');

    const pickerHtml = await renderLocale(
      'en',
      createElement(PackageStandPicker, {
        detail: DETAIL,
        activeStandCode: 'finish',
        direction: 'left',
        locale: 'en',
      }),
    );
    expect(pickerHtml).toContain('motion-reduce:transition-none');
  });
});

describe('pruneUnavailableSeatIds (C-29)', () => {
  it('keeps only free and held_by_you seats when refreshing availability', () => {
    const selected = new Set([1, 2, 3, 99]);
    const pruned = pruneUnavailableSeatIds(selected, [SEAT_FREE, SEAT_HELD, SEAT_TAKEN]);
    expect([...pruned].sort((a, b) => a - b)).toEqual([1, 2]);
  });
});

const EXPECTED_DAY_STATUS: Record<
  Locale,
  {
    viewThisDay: string;
    bookThisDay: string;
    labels: Record<'draft' | 'closed' | 'finished' | 'cancelled', string>;
  }
> = {
  en: {
    viewThisDay: 'View this day',
    bookThisDay: 'Book this day only',
    labels: {
      draft: 'Not yet on sale',
      closed: 'Sales closed',
      finished: 'Finished',
      cancelled: 'Cancelled',
    },
  },
  ja: {
    viewThisDay: 'この日の詳細を見る',
    bookThisDay: 'この日だけ予約する',
    labels: {
      draft: '発売前',
      closed: '販売終了',
      finished: '終了',
      cancelled: '中止',
    },
  },
  vi: {
    viewThisDay: 'Xem ngày này',
    bookThisDay: 'Chỉ mua ngày này',
    labels: {
      draft: 'Chưa mở bán',
      closed: 'Đã đóng bán',
      finished: 'Đã kết thúc',
      cancelled: 'Đã huỷ',
    },
  },
};

describe('PackageDaysList off-sale day status badges and link labels', () => {
  it.each(['en', 'ja', 'vi'] as const)(
    'shows status badge and viewThisDay for off-sale days while keeping bookThisDay without badge for on_sale (%s)',
    async (locale) => {
      const expected = EXPECTED_DAY_STATUS[locale];
      const onSaleHtml = await renderLocale(locale, createElement(PackageDaysList, { detail: DETAIL, locale }));
      expect(onSaleHtml).toContain(`aria-label="${expected.bookThisDay} `);
      expect(onSaleHtml).not.toContain(expected.viewThisDay);
      for (const label of Object.values(expected.labels)) {
        expect(onSaleHtml).not.toContain(label);
      }

      for (const status of ['draft', 'closed', 'finished', 'cancelled'] as const) {
        const offSaleDetail: PackageDetail = {
          ...DETAIL,
          days: [{ ...DETAIL.days[0]!, status }],
        };
        const html = await renderLocale(locale, createElement(PackageDaysList, { detail: offSaleDetail, locale }));
        expect(html, `${locale}:${status}`).toContain(expected.labels[status]);
        expect(html, `${locale}:${status}`).toContain(`aria-label="${expected.viewThisDay} `);
        expect(html, `${locale}:${status}`).not.toContain(expected.bookThisDay);
        if (status === 'cancelled') {
          expect(html, `${locale}:${status}`).toContain('border-finish bg-surface');
          expect(html, `${locale}:${status}`).toContain('text-finish');
        } else {
          expect(html, `${locale}:${status}`).toContain('border-field bg-mist');
        }
      }
    },
  );
});
