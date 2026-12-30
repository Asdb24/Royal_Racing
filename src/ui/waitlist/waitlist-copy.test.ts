import { describe, expect, it } from 'vitest';
import enWaitlist from '../../../messages/en/waitlist.json';
import jaWaitlist from '../../../messages/ja/waitlist.json';
import viWaitlist from '../../../messages/vi/waitlist.json';

function flattenStrings(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof obj === 'string') {
    out[prefix] = obj;
    return out;
  }
  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const next = prefix ? `${prefix}.${k}` : k;
      Object.assign(out, flattenStrings(v, next));
    }
  }
  return out;
}

function extractPlaceholders(template: string): string[] {
  const matches = template.matchAll(/\{(\w+)(?:\s*,|\s*\})/g);
  return [...new Set([...matches].map((m) => m[1]!))].sort();
}

const enFlat = flattenStrings(enWaitlist.waitlist);
const jaFlat = flattenStrings(jaWaitlist.waitlist);
const viFlat = flattenStrings(viWaitlist.waitlist);

describe('waitlist message parity and copy hygiene', () => {
  it('keeps exact key and ICU placeholder parity across en, ja, and vi', () => {
    const enKeys = Object.keys(enFlat).sort();
    expect(Object.keys(jaFlat).sort()).toEqual(enKeys);
    expect(Object.keys(viFlat).sort()).toEqual(enKeys);

    for (const key of enKeys) {
      expect(enFlat[key]!.trim().length, `empty en.${key}`).toBeGreaterThan(0);
      expect(jaFlat[key]!.trim().length, `empty ja.${key}`).toBeGreaterThan(0);
      expect(viFlat[key]!.trim().length, `empty vi.${key}`).toBeGreaterThan(0);

      const enPh = extractPlaceholders(enFlat[key]!);
      expect(extractPlaceholders(jaFlat[key]!), `ja placeholders: ${key}`).toEqual(enPh);
      expect(extractPlaceholders(viFlat[key]!), `vi placeholders: ${key}`).toEqual(enPh);
    }
  });

  it('has zero em dashes and uses British spelling in English', () => {
    for (const [loc, flat] of [['en', enFlat], ['ja', jaFlat], ['vi', viFlat]] as const) {
      for (const [key, value] of Object.entries(flat)) {
        expect(value, `${loc}.${key} contains em dash`).not.toContain('\u2014');
      }
    }

    const bannedUs = [/\bcanceled\b/i, /\bcanceling\b/i, /\borganizer\b/i, /\bcolor\b/i, /\bwaitlist\b/i];
    for (const [key, value] of Object.entries(enFlat)) {
      for (const pattern of bannedUs) {
        expect(value, `en.${key} matched ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it('keeps the race day explanation to two concise sentences mentioning email and hold time', () => {
    const sentences = (enFlat.howItWorks!.match(/[^.!?]+[.!?]/g) ?? []).map((part) => part.trim());
    expect(sentences).toHaveLength(2);
    expect(enFlat.howItWorks).toMatch(/email/i);
    expect(enFlat.howItWorks).toContain('{minutes}');
  });
});
