import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import ja from '../../messages/ja.json';
import vi from '../../messages/vi.json';

type MessageRecord = Record<string, unknown>;

function flatten(obj: MessageRecord, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      Object.assign(out, flatten(v as MessageRecord, fullKey));
    } else if (typeof v === 'string') {
      out[fullKey] = v;
    } else {
      throw new Error(`Expected string or nested object at ${fullKey}`);
    }
  }
  return out;
}

function placeholders(text: string): string[] {
  const found = new Set<string>();
  const re = /\{([a-zA-Z0-9_]+)(?:,|\})/g;
  for (const m of text.matchAll(re)) {
    if (m[1]) found.add(m[1]);
  }
  return [...found].sort();
}

const enFlat = flatten(en);
const jaFlat = flatten(ja);
const viFlat = flatten(vi);

const japaneseScriptRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
const vietnameseSpecificRe =
  /[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ]/;

describe('message catalogs (en, ja, vi)', () => {
  it('have the exact same keys across all three languages', () => {
    const expected = Object.keys(enFlat).sort();
    expect(Object.keys(jaFlat).sort()).toEqual(expected);
    expect(Object.keys(viFlat).sort()).toEqual(expected);
  });

  it('have the exact same placeholder variables per key', () => {
    for (const key of Object.keys(enFlat)) {
      const enVars = placeholders(enFlat[key]!);
      expect(placeholders(jaFlat[key] ?? ''), `ja placeholders for ${key}`).toEqual(enVars);
      expect(placeholders(viFlat[key] ?? ''), `vi placeholders for ${key}`).toEqual(enVars);
    }
  });

  it('contain no empty or whitespace-only strings', () => {
    for (const [locale, flat] of [
      ['en', enFlat],
      ['ja', jaFlat],
      ['vi', viFlat],
    ] as const) {
      for (const [key, value] of Object.entries(flat)) {
        expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('contain no Japanese script in en or vi (except nav.switchToJa)', () => {
    for (const [locale, flat] of [
      ['en', enFlat],
      ['vi', viFlat],
    ] as const) {
      for (const [key, value] of Object.entries(flat)) {
        if (key === 'nav.switchToJa') continue;
        expect(japaneseScriptRe.test(value), `${locale}.${key}: "${value}"`).toBe(false);
      }
    }
  });

  it('contain no Vietnamese diacritics in en or ja (except nav.switchToVi)', () => {
    for (const [locale, flat] of [
      ['en', enFlat],
      ['ja', jaFlat],
    ] as const) {
      for (const [key, value] of Object.entries(flat)) {
        if (key === 'nav.switchToVi') continue;
        expect(vietnameseSpecificRe.test(value), `${locale}.${key}: "${value}"`).toBe(false);
      }
    }
  });

  it('contain no internal build jargon exposed to users', () => {
    const bannedPatterns = [
      /foundation build/i,
      /coming next/i,
      /土台/,
      /準備中/,
      /nền móng/i,
      /sắp mở/i,
    ];
    for (const [locale, flat] of [
      ['en', enFlat],
      ['ja', jaFlat],
      ['vi', viFlat],
    ] as const) {
      for (const [key, value] of Object.entries(flat)) {
        for (const pattern of bannedPatterns) {
          expect(pattern.test(value), `${locale}.${key} matched ${pattern}: "${value}"`).toBe(
            false,
          );
        }
      }
    }
  });
});
