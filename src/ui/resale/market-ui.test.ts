import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildStandFilterOptions,
  formatRefundWindow,
  resolveResaleBlockReason,
} from './market-format';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      out.push(...flattenKeys(v as Record<string, unknown>, full));
    } else if (typeof v === 'string') {
      out.push(full);
    }
  }
  return out;
}

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...listFilesRecursive(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const MULTI_VENUE_OPTIONS = {
  raceDays: [
    {
      id: 1,
      slug: 'kyoto-2027-10-02',
      onDate: '2027-10-02',
      venueNameEn: 'Kyoto Racecourse',
      venueNameJa: '京都競馬場',
      raceNameEn: 'Autumn Stakes',
      raceNameJa: null,
    },
    {
      id: 2,
      slug: 'tokyo-2027-10-10',
      onDate: '2027-10-10',
      venueNameEn: 'Tokyo Racecourse',
      venueNameJa: '東京競馬場',
      raceNameEn: 'Tokyo Cup',
      raceNameJa: null,
    },
  ],
  stands: [
    { id: 10, raceDayId: 1, code: 'main' as const, kind: 'reserved' as const },
    { id: 10, raceDayId: 1, code: 'main' as const, kind: 'reserved' as const },
    { id: 20, raceDayId: 2, code: 'main' as const, kind: 'reserved' as const },
    { id: 21, raceDayId: 2, code: 'finish' as const, kind: 'reserved' as const },
  ],
};

describe('buildStandFilterOptions', () => {
  it('deduplicates stands by id and uses venue names only when two venues share a stand code', () => {
    const opts = buildStandFilterOptions(
      MULTI_VENUE_OPTIONS,
      undefined,
      'en',
      (code) => (code === 'main' ? 'Main stand' : 'Finish stand'),
    );

    expect(opts).toEqual([
      { value: '10', label: 'Main stand (Kyoto Racecourse)' },
      { value: '20', label: 'Main stand (Tokyo Racecourse)' },
      { value: '21', label: 'Finish stand' },
    ]);
  });

  it('scopes stand options to the chosen race day without venue suffix', () => {
    const opts = buildStandFilterOptions(
      MULTI_VENUE_OPTIONS,
      1,
      'ja',
      () => 'メインスタンド',
    );
    expect(opts).toEqual([{ value: '10', label: 'メインスタンド' }]);
  });
});

describe('resolveResaleBlockReason', () => {
  const base = {
    status: 'listed' as const,
    holdExpiresAtIso: null as string | null,
    nowIso: '2027-09-01T00:00:00.000Z',
    salesOpen: true,
    viewerSignedIn: true,
    viewerEmailVerified: true,
    viewerIsDemo: false,
    listingIsDemo: false,
    demoResetInProgress: false,
    isOwnListing: false,
    viewerHoldingThis: false,
    atDailyLimit: false,
  };

  it('returns ready when viewer can hold the listing', () => {
    expect(resolveResaleBlockReason(base)).toBe('ready');
  });

  it('respects precedence across sold, sales closed, demo mismatch, reset, own, viewer holding, held, signed out, unverified, daily limit', () => {
    expect(resolveResaleBlockReason({ ...base, status: 'sold', salesOpen: false })).toBe('sold');
    expect(resolveResaleBlockReason({ ...base, salesOpen: false })).toBe('sales_closed');
    expect(resolveResaleBlockReason({ ...base, viewerIsDemo: true, listingIsDemo: false })).toBe('demo_mismatch');
    expect(resolveResaleBlockReason({ ...base, viewerIsDemo: true, listingIsDemo: true, demoResetInProgress: true })).toBe('demo_reset');
    expect(resolveResaleBlockReason({ ...base, isOwnListing: true })).toBe('own_ticket');
    expect(resolveResaleBlockReason({ ...base, viewerHoldingThis: true, status: 'held', holdExpiresAtIso: '2027-09-01T00:10:00.000Z' })).toBe('viewer_holding');
    expect(resolveResaleBlockReason({ ...base, status: 'held', holdExpiresAtIso: '2027-09-01T00:10:00.000Z' })).toBe('held_by_other');
    expect(resolveResaleBlockReason({ ...base, viewerSignedIn: false })).toBe('signed_out');
    expect(resolveResaleBlockReason({ ...base, viewerEmailVerified: false })).toBe('unverified');
    expect(resolveResaleBlockReason({ ...base, atDailyLimit: true })).toBe('daily_limit');
  });

  it('treats an expired hold as available to hold again', () => {
    expect(
      resolveResaleBlockReason({
        ...base,
        status: 'held',
        holdExpiresAtIso: '2027-08-31T23:59:59.000Z',
      }),
    ).toBe('ready');
  });
});

describe('formatRefundWindow', () => {
  it('uses days at or above 72 exact hours and hours otherwise', () => {
    expect(formatRefundWindow(168, (d) => `${d}d`, (h) => `${h}h`)).toBe('7d');
    expect(formatRefundWindow(72, (d) => `${d}d`, (h) => `${h}h`)).toBe('3d');
    expect(formatRefundWindow(48, (d) => `${d}d`, (h) => `${h}h`)).toBe('48h');
    expect(formatRefundWindow(75, (d) => `${d}d`, (h) => `${h}h`)).toBe('75h');
  });
});

describe('resale market UI static accessibility and copy checks', () => {
  const resaleUiFiles = [
    ...listFilesRecursive(path.resolve(process.cwd(), 'src/ui/resale')).filter((f) =>
      path.basename(f).startsWith('market-'),
    ),
    ...listFilesRecursive(path.resolve(process.cwd(), 'src/app/[locale]/resale')),
  ];

  it('enforces the 16px floor (no text-xs or text-sm) across all resale market files', () => {
    expect(resaleUiFiles.length).toBeGreaterThanOrEqual(8);
    for (const file of resaleUiFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/\btext-(?:xs|sm)\b/);
    }
  });

  it('avoids duplicate aria-label on repeated buy links that already carry sr-only text', () => {
    const rowPath = path.resolve(process.cwd(), 'src/ui/resale/market-listing-row.tsx');
    const source = readFileSync(rowPath, 'utf8');
    expect(source).toContain('sr-only');
    expect(source).not.toMatch(/aria-label=/);
  });

  it('references every resale.market key across src/ and avoids em/en dashes and US canceled spelling', () => {
    const enJson = JSON.parse(
      readFileSync(path.resolve(process.cwd(), 'messages/en/resale.json'), 'utf8'),
    ) as { resale: { market: Record<string, unknown> } };
    const marketKeys = flattenKeys(enJson.resale.market);
    const allSrc = [
      ...listFilesRecursive(path.resolve(process.cwd(), 'src/ui/resale')),
      ...listFilesRecursive(path.resolve(process.cwd(), 'src/ui/checkout')),
      ...listFilesRecursive(path.resolve(process.cwd(), 'src/ui/orders')),
      ...listFilesRecursive(path.resolve(process.cwd(), 'src/app/[locale]/resale')),
      path.resolve(process.cwd(), 'src/app/[locale]/race-days/[slug]/page.tsx'),
    ]
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');

    for (const key of marketKeys) {
      const leaf = key.split('.').at(-1)!;
      const referenced =
        allSrc.includes(`'${key}'`) ||
        allSrc.includes(`"${key}"`) ||
        allSrc.includes(`'${leaf}'`) ||
        allSrc.includes(`"${leaf}"`);
      expect(referenced, `unused resale.market key: ${key}`).toBe(true);
    }

    for (const locale of ['en', 'ja', 'vi'] as const) {
      const raw = readFileSync(
        path.resolve(process.cwd(), `messages/${locale}/resale.json`),
        'utf8',
      );
      expect(raw, locale).not.toMatch(/[\u2013\u2014]/);
      if (locale === 'en') {
        expect(raw).not.toMatch(/\bcanceled\b/i);
        expect(raw).not.toMatch(/\borganizer\b/i);
      }
    }
  });
});
