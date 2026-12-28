import { expect, it } from 'vitest';
import en from '../../messages/en.json';
import ja from '../../messages/ja.json';
import vi from '../../messages/vi.json';

type MessageRecord = Record<string, unknown>;

const CATALOGS = { en, ja, vi } as const;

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

const flatByLocale = {
  en: flatten(en),
  ja: flatten(ja),
  vi: flatten(vi),
} as const;

const japaneseScriptRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
const vietnameseSpecificRe =
  /[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ]/;
const kanjiOnlyRe = /^[\u4E00-\u9FFF\u3005]+$/;
const hiraganaOnlyRe = /^[\u3040-\u309F\u30FC]+$/;

it('has the exact same keys across all three languages', () => {
  const expected = Object.keys(flatByLocale.en).sort();
  expect(Object.keys(flatByLocale.ja).sort()).toEqual(expected);
  expect(Object.keys(flatByLocale.vi).sort()).toEqual(expected);
});

it('has the exact same placeholder variables per key', () => {
  for (const key of Object.keys(flatByLocale.en)) {
    const enVars = placeholders(flatByLocale.en[key]!);
    expect(placeholders(flatByLocale.ja[key] ?? ''), `ja placeholders for ${key}`).toEqual(enVars);
    expect(placeholders(flatByLocale.vi[key] ?? ''), `vi placeholders for ${key}`).toEqual(enVars);
  }
});

it('contains no empty or whitespace-only strings', () => {
  for (const [locale, flat] of Object.entries(flatByLocale)) {
    for (const [key, value] of Object.entries(flat)) {
      expect(value.trim().length, `${locale}.${key}`).toBeGreaterThan(0);
    }
  }
});

it('contains no Japanese script in en or vi (except nav.switchToJa)', () => {
  for (const locale of ['en', 'vi'] as const) {
    for (const [key, value] of Object.entries(flatByLocale[locale])) {
      if (key === 'nav.switchToJa') continue;
      expect(japaneseScriptRe.test(value), `${locale}.${key}: "${value}"`).toBe(false);
    }
  }
});

it('contains no Vietnamese diacritics in en or ja (except nav.switchToVi)', () => {
  for (const locale of ['en', 'ja'] as const) {
    for (const [key, value] of Object.entries(flatByLocale[locale])) {
      if (key === 'nav.switchToVi') continue;
      expect(vietnameseSpecificRe.test(value), `${locale}.${key}: "${value}"`).toBe(false);
    }
  }
});

it('contains no internal build jargon exposed to users', () => {
  const bannedPatterns = [/foundation build/i, /coming next/i, /土台/, /準備中/, /nền móng/i, /sắp mở/i];
  for (const [locale, flat] of Object.entries(flatByLocale)) {
    for (const [key, value] of Object.entries(flat)) {
      for (const pattern of bannedPatterns) {
        expect(pattern.test(value), `${locale}.${key} matched ${pattern}`).toBe(false);
      }
    }
  }
});

it('uses identical labels for identical link destinations across all locales (WCAG 3.2.4)', () => {
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    expect(catalog.footer.glossary, `${locale} footer.glossary`).toBe(catalog.nav.glossary);
    expect(catalog.home.glossaryLink, `${locale} home.glossaryLink`).toBe(catalog.nav.glossary);
    expect(catalog.help.glossaryLink, `${locale} help.glossaryLink`).toBe(catalog.nav.glossary);
    expect(catalog.footer.accessibility, `${locale} footer.accessibility`).toBe(
      catalog.nav.accessibility,
    );
    expect(catalog.help.accessibilityLink, `${locale} help.accessibilityLink`).toBe(
      catalog.nav.accessibility,
    );
    expect(catalog.footer.help, `${locale} footer.help`).toBe(catalog.nav.help);
    expect(catalog.notFound.helpLink, `${locale} notFound.helpLink`).toBe(catalog.nav.help);
    expect(catalog.home.heroCta, `${locale} home.heroCta`).toBe(catalog.footer.howToBuy);
    expect(catalog.glossary.backHome, `${locale} glossary.backHome`).toBe(catalog.nav.home);
    expect(catalog.accessibility.backHome, `${locale} accessibility.backHome`).toBe(
      catalog.nav.home,
    );
    expect(catalog.help.backHome, `${locale} help.backHome`).toBe(catalog.nav.home);
    expect(catalog.notFound.backHome, `${locale} notFound.backHome`).toBe(catalog.nav.home);
  }
});

it('places furigana only on kanji compounds in Japanese glossary terms', () => {
  const rubyPattern = /\[([^\]|]+)\|([^\]]+)\]/g;
  for (const [key, item] of Object.entries(ja.glossary.items)) {
    const matches = [...item.term.matchAll(rubyPattern)];
    if (key === 'furlong') {
      expect(matches, 'katakana furlong must have no furigana').toHaveLength(0);
    }
    for (const match of matches) {
      const base = match[1] ?? '';
      const reading = match[2] ?? '';
      expect(kanjiOnlyRe.test(base), `base "${base}" in ja.glossary.items.${key}`).toBe(true);
      expect(hiraganaOnlyRe.test(reading), `reading "${reading}" in ja.glossary.items.${key}`).toBe(
        true,
      );
    }
  }
});
