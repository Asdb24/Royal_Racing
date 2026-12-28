import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import {
  MESSAGE_GROUPS,
  loadLocaleGroupMessages,
  loadMessages,
  type AppMessages,
  type MessageGroup,
} from './messages';

type MessageRecord = Record<string, unknown>;

function readGroupSync(locale: 'en' | 'ja' | 'vi', group: MessageGroup): MessageRecord {
  const filePath = path.resolve(process.cwd(), 'messages', locale, `${group}.json`);
  return JSON.parse(readFileSync(filePath, 'utf8')) as MessageRecord;
}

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

const japaneseScriptRe = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
const vietnameseSpecificRe =
  /[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ]/;
const kanjiOnlyRe = /^[\u4E00-\u9FFF\u3005]+$/;
const hiraganaOnlyRe = /^[\u3040-\u309F\u30FC]+$/;
const bannedPatterns = [/foundation build/i, /coming next/i, /土台/, /準備中/, /nền móng/i, /sắp mở/i];

const groupsByLocale = {
  en: Object.fromEntries(MESSAGE_GROUPS.map((g) => [g, readGroupSync('en', g)])) as Record<
    MessageGroup,
    MessageRecord
  >,
  ja: Object.fromEntries(MESSAGE_GROUPS.map((g) => [g, readGroupSync('ja', g)])) as Record<
    MessageGroup,
    MessageRecord
  >,
  vi: Object.fromEntries(MESSAGE_GROUPS.map((g) => [g, readGroupSync('vi', g)])) as Record<
    MessageGroup,
    MessageRecord
  >,
};

function registerGroupTests(group: MessageGroup): void {
  const flatEn = flatten(groupsByLocale.en[group]);
  const flatJa = flatten(groupsByLocale.ja[group]);
  const flatVi = flatten(groupsByLocale.vi[group]);

  describe(`group: ${group}`, () => {
    it('has the exact same keys across all three languages', () => {
      const expected = Object.keys(flatEn).sort();
      expect(Object.keys(flatJa).sort()).toEqual(expected);
      expect(Object.keys(flatVi).sort()).toEqual(expected);
    });

    it('has the exact same placeholder variables per key', () => {
      for (const key of Object.keys(flatEn)) {
        const enVars = placeholders(flatEn[key]!);
        expect(placeholders(flatJa[key] ?? ''), `ja placeholders for ${group}.${key}`).toEqual(enVars);
        expect(placeholders(flatVi[key] ?? ''), `vi placeholders for ${group}.${key}`).toEqual(enVars);
      }
    });

    it('contains no empty strings, cross-script leaks, or build jargon', () => {
      for (const [locale, flat] of [
        ['en', flatEn],
        ['ja', flatJa],
        ['vi', flatVi],
      ] as const) {
        for (const [key, value] of Object.entries(flat)) {
          expect(value.trim().length, `${locale}/${group}.${key}`).toBeGreaterThan(0);
          if (locale !== 'ja' && key !== 'nav.switchToJa') {
            expect(japaneseScriptRe.test(value), `${locale}/${group}.${key}: "${value}"`).toBe(false);
          }
          if (locale !== 'vi' && key !== 'nav.switchToVi') {
            expect(vietnameseSpecificRe.test(value), `${locale}/${group}.${key}: "${value}"`).toBe(false);
          }
          for (const pattern of bannedPatterns) {
            expect(pattern.test(value), `${locale}/${group}.${key} matched ${pattern}`).toBe(false);
          }
          if (group === 'admin' || group === 'gate') {
            expect(value.includes('\u2014'), `${locale}/${group}.${key} must not contain em dash: "${value}"`).toBe(false);
            expect(value.includes('\u2013'), `${locale}/${group}.${key} must not contain en dash: "${value}"`).toBe(false);
          }
        }
      }
    });
  });
}

it('defines no duplicate top-level namespaces across groups', () => {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    const seen = new Map<string, MessageGroup>();
    for (const group of MESSAGE_GROUPS) {
      for (const ns of Object.keys(groupsByLocale[locale][group])) {
        expect(seen.has(ns), `duplicate namespace "${ns}" in ${locale}/${group} and ${seen.get(ns)}`).toBe(false);
        seen.set(ns, group);
      }
    }
  }
});

for (const group of MESSAGE_GROUPS) {
  registerGroupTests(group);
}

it('loads and merges all 8 groups through the single loader', async () => {
  const [grouped, merged] = await Promise.all([
    loadLocaleGroupMessages('en'),
    loadMessages('en'),
  ]);
  expect(Object.keys(grouped).sort()).toEqual([...MESSAGE_GROUPS].sort());
  expect(merged.nav.home).toBe('Home');
  expect(merged.common.source.label).toBe('Source');
  expect(merged.season.heading).toBe('Season calendar');
  expect(merged.glossary.items.jump.note).toBe('J·G1 to J·G3');
});

it('uses identical labels for identical link destinations across all locales (WCAG 3.2.4)', async () => {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    const catalog = await loadMessages(locale);
    expect(catalog.footer.glossary, `${locale} footer.glossary`).toBe(catalog.nav.glossary);
    expect(catalog.home.glossaryLink, `${locale} home.glossaryLink`).toBe(catalog.nav.glossary);
    expect(catalog.help.glossaryLink, `${locale} help.glossaryLink`).toBe(catalog.nav.glossary);
    expect(catalog.footer.accessibility, `${locale} footer.accessibility`).toBe(catalog.nav.accessibility);
    expect(catalog.help.accessibilityLink, `${locale} help.accessibilityLink`).toBe(catalog.nav.accessibility);
    expect(catalog.footer.help, `${locale} footer.help`).toBe(catalog.nav.help);
    expect(catalog.notFound.helpLink, `${locale} notFound.helpLink`).toBe(catalog.nav.help);
    expect(catalog.home.heroCta, `${locale} home.heroCta`).toBe(catalog.footer.howToBuy);
    expect(catalog.glossary.backHome, `${locale} glossary.backHome`).toBe(catalog.nav.home);
    expect(catalog.accessibility.backHome, `${locale} accessibility.backHome`).toBe(catalog.nav.home);
    expect(catalog.help.backHome, `${locale} help.backHome`).toBe(catalog.nav.home);
    expect(catalog.notFound.backHome, `${locale} notFound.backHome`).toBe(catalog.nav.home);
  }
});

it('places furigana only on kanji compounds in Japanese glossary terms', async () => {
  const ja = await loadMessages('ja');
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
      expect(hiraganaOnlyRe.test(reading), `reading "${reading}" in ja.glossary.items.${key}`).toBe(true);
    }
  }
});

it('enforces typed message keys via next-intl AppConfig', async () => {
  const messages: AppMessages = await loadMessages('en');
  const t = createTranslator({ locale: 'en', messages, namespace: 'common.source' });
  expect(t('label')).toBe('Source');
  // @ts-expect-error invalid message key must fail type checking
  expect(() => t('doesNotExist')).not.toBeUndefined();
});

it('contains no em-dash or en-dash characters in any message value (L1)', () => {
  for (const locale of ['en', 'ja', 'vi'] as const) {
    for (const group of MESSAGE_GROUPS) {
      const flat = flatten(groupsByLocale[locale][group]);
      for (const [key, value] of Object.entries(flat)) {
        expect(value, `${locale}/${group}.${key}`).not.toMatch(/[\u2013\u2014]/);
      }
    }
  }
});

it('defines notFound.backSeason across all three locales (M10)', () => {
  expect((groupsByLocale.en.common.notFound as Record<string, string>).backSeason).toBe('Browse season schedule');
  expect((groupsByLocale.ja.common.notFound as Record<string, string>).backSeason).toBe('シーズン日程を見る');
  expect((groupsByLocale.vi.common.notFound as Record<string, string>).backSeason).toBe('Xem lịch đua mùa giải');
});
