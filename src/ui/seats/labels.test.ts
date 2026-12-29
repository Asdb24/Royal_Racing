import { describe, expect, it } from 'vitest';
import { formatMoneyMinor } from './format-money';
import { formatLabel, getSeatLabels } from './labels';

function collectKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  const entries = Object.entries(obj as Record<string, unknown>);
  return entries
    .flatMap(([key, val]) => collectKeys(val, prefix ? `${prefix}.${key}` : key))
    .sort();
}

function collectPlaceholders(obj: unknown, prefix = ''): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (typeof obj === 'string') {
    const found = new Set<string>();
    for (const m of obj.matchAll(/\{([a-zA-Z0-9_]+)(?:,|\})/g)) {
      if (m[1]) found.add(m[1]);
    }
    out[prefix] = [...found].sort();
    return out;
  }
  if (typeof obj === 'object' && obj !== null) {
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      Object.assign(out, collectPlaceholders(val, prefix ? `${prefix}.${key}` : key));
    }
  }
  return out;
}

describe('seat labels', () => {
  const en = getSeatLabels('en');
  const ja = getSeatLabels('ja');
  const vi = getSeatLabels('vi');

  it('has identical key trees across en, ja, and vi', () => {
    const enKeys = collectKeys(en);
    expect(collectKeys(ja)).toEqual(enKeys);
    expect(collectKeys(vi)).toEqual(enKeys);
  });

  it('has non-empty strings and matching placeholders across locales', () => {
    const enTokens = collectPlaceholders(en);
    const jaTokens = collectPlaceholders(ja);
    const viTokens = collectPlaceholders(vi);

    expect(jaTokens).toEqual(enTokens);
    expect(viTokens).toEqual(enTokens);

    for (const [key, val] of Object.entries(collectPlaceholders(en))) {
      expect(val, `en.${key}`).toBeDefined();
    }
    const assertNonEmpty = (node: unknown, path: string): void => {
      if (typeof node === 'string') {
        expect(node.trim().length, `Empty string at ${path}`).toBeGreaterThan(0);
        return;
      }
      if (typeof node === 'object' && node !== null) {
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          assertNonEmpty(v, path ? `${path}.${k}` : k);
        }
      }
    };
    assertNonEmpty(en, 'en');
    assertNonEmpty(ja, 'ja');
    assertNonEmpty(vi, 'vi');
  });

  it('replaces placeholders safely including dollar signs', () => {
    expect(formatLabel('Price: {price}, Seat {seat}', { price: '$280', seat: 'E9' })).toBe(
      'Price: $280, Seat E9',
    );
    expect(formatLabel('Keep {unknown} intact', {})).toBe('Keep {unknown} intact');
    expect(formatLabel('{n} / {n}', { n: 6 })).toBe('6 / 6');
  });

  it('expands ICU plural rules for singular and plural counts', () => {
    expect(formatLabel(en.holdBar.extensionsRemaining, { count: 1 })).toBe('1 extension left');
    expect(formatLabel(en.holdBar.extensionsRemaining, { count: 2 })).toBe('2 extensions left');
    expect(formatLabel(en.holdBar.summarySeats, { count: 1, seats: 'E9' })).toBe('Holding 1 seat: E9');
    expect(formatLabel(en.holdBar.summarySeats, { count: 2, seats: 'E9, E10' })).toBe('Holding 2 seats: E9, E10');
    expect(formatLabel(en.holdBar.summaryStanding, { count: 1 })).toBe('Holding 1 standing place');
    expect(formatLabel(en.holdBar.summaryStanding, { count: 3 })).toBe('Holding 3 standing places');
    expect(formatLabel(en.finder.matchCount, { count: 1 })).toBe('1 stand matches');
    expect(formatLabel(en.finder.matchCount, { count: 4 })).toBe('4 stands match');
  });
});

describe('formatMoneyMinor', () => {
  it('formats USD cents cleanly without trailing .00 for whole dollars', () => {
    expect(formatMoneyMinor(28000, 'USD', 'en')).toBe('$280');
    expect(formatMoneyMinor(28050, 'USD', 'en')).toBe('$280.50');
    expect(formatMoneyMinor(0, 'USD', 'en')).toBe('$0');
    expect(formatMoneyMinor(28000, 'USD', 'ja')).toBe('$280');
  });

  it('formats JPY whole yen with thousand separators and no decimals', () => {
    expect(formatMoneyMinor(30000, 'JPY', 'ja')).toBe('¥30,000');
    expect(formatMoneyMinor(30000, 'JPY', 'en')).toBe('¥30,000');
    expect(formatMoneyMinor(30000, 'JPY', 'vi')).toBe('¥30.000');
  });

  it('guards against NaN, Infinity, and negative values', () => {
    expect(formatMoneyMinor(Number.NaN, 'USD', 'en')).toBe('$0');
    expect(formatMoneyMinor(Number.POSITIVE_INFINITY, 'JPY', 'ja')).toBe('¥0');
    expect(formatMoneyMinor(-5000, 'USD', 'en')).toBe('$0');
  });
});
