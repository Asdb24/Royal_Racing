import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveSaleCopyKeys } from './sale-copy';
import { pickCurrentSeasonSummary } from './season-summary';

describe('sale state copy', () => {
  it('shows See race day and not-open note when canSell is false', () => {
    expect(resolveSaleCopyKeys(false)).toEqual({
      ctaKey: 'seeRaceDay',
      showSalesNotOpen: true,
    });
  });

  it('shows Choose seats and hides not-open note when canSell is true', () => {
    expect(resolveSaleCopyKeys(true)).toEqual({
      ctaKey: 'chooseSeats',
      showSalesNotOpen: false,
    });
  });

  it('contains no internal portfolio demo copy in home messages', () => {
    const banned = [/portfolio\s*demo/i, /ポートフォリオ/, /bản\s*demo\s*portfolio/i];
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const file = path.resolve(process.cwd(), 'messages', locale, 'home.json');
      const raw = readFileSync(file, 'utf8');
      for (const re of banned) {
        expect(re.test(raw), `${locale}/home.json matched ${re}`).toBe(false);
      }
    }
  });
});

describe('current season summary', () => {
  it('picks only the current season count instead of summing future projected seasons', () => {
    const summary = pickCurrentSeasonSummary([
      { season: 2028, count: 865 },
      { season: 2027, count: 866 },
    ]);
    expect(summary).toEqual({ seasonYear: 2027, raceCount: 866 });
  });

  it('skips empty seasons and returns null when empty', () => {
    expect(pickCurrentSeasonSummary([{ season: 2026, count: 0 }, { season: 2027, count: 866 }])).toEqual({
      seasonYear: 2027,
      raceCount: 866,
    });
    expect(pickCurrentSeasonSummary([])).toBeNull();
  });
});
