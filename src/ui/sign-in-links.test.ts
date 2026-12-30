import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import type { PackageDetail, PackageStandOption } from '@/modules/packages';
import { PackageErrorAlert } from '@/ui/packages/package-error-alert';
import { PackageSummaryPanel } from '@/ui/packages/package-summary-panel';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !entry.includes('.test.')) {
      out.push(full);
    }
  }
  return out;
}

const STAND: PackageStandOption = {
  standId: 10,
  code: 'finish',
  capacity: 40,
  covered: true,
  currency: 'JPY',
  totalOriginalMinor: 20_000,
  totalDiscountedMinor: 17_000,
  perDay: [],
};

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
  stands: [STAND],
};

function extractDecodedNext(html: string): string | null {
  const match = html.match(/href="\/sign-in\?next=([^"&]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

describe('sign-in next= links static guard', () => {
  it('never wraps an unlocalized literal path directly in encodeURIComponent for ?next=', () => {
    const root = process.cwd();
    const files = [
      ...collectSourceFiles(join(root, 'src', 'ui')),
      ...collectSourceFiles(join(root, 'src', 'app')),
    ];
    const literalNextPattern = /(?:sign-in|sign-up|verify|demo)\?next=\$\{encodeURIComponent\((['"`])\/(?!\$\{)/;
    const offenders: string[] = [];

    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (literalNextPattern.test(line)) {
          offenders.push(`${relative(root, file).replace(/\\/g, '/')}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});

describe('package sign-in links preserve locale and stand query (C-02)', () => {
  const expectedByLocale: Array<[Locale, string]> = [
    ['en', '/packages/spring-double?stand=finish'],
    ['ja', '/ja/packages/spring-double?stand=finish'],
    ['vi', '/vi/packages/spring-double?stand=finish'],
  ];

  it.each(expectedByLocale)('PackageSummaryPanel decodes next to %s -> %s', async (locale, expectedNext) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale, messages, timeZone: 'Asia/Tokyo' },
        createElement(PackageSummaryPanel, {
          detail: DETAIL,
          activeStand: STAND,
          selectedCount: 1,
          holdMinutes: 10,
          viewerState: 'guest',
          demoMismatch: false,
          isPending: false,
          locale,
        }),
      ),
    );
    expect(extractDecodedNext(html)).toBe(expectedNext);
  });

  it.each(expectedByLocale)('PackageErrorAlert decodes next to %s -> %s', async (locale, expectedNext) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale, messages, timeZone: 'Asia/Tokyo' },
        createElement(PackageErrorAlert, {
          state: {
            status: 'error',
            attemptId: 1,
            errorCode: 'UNAUTHENTICATED',
            errorRaceDayId: null,
            selectedSeatIds: [],
            conflicts: [],
            waitlistStandIds: [],
            limitError: null,
          },
          detail: DETAIL,
          standCode: 'finish',
          seats: [],
          direction: 'left',
          locale,
          summaryRef: { current: null },
        }),
      ),
    );
    expect(extractDecodedNext(html)).toBe(expectedNext);
  });
});
