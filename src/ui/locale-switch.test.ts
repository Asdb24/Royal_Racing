import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LOCALE_LABEL_KEY,
  LOCALE_SHORT_CODES,
  buildLocaleHref,
  computePopoverPosition,
} from './locale-switch-helpers';

describe('locale-switch-helpers', () => {
  it('maps each locale to its short visible code and native label key', () => {
    expect(LOCALE_SHORT_CODES).toEqual({
      en: 'EN',
      ja: '日本語',
      vi: 'VI',
    });
    expect(LOCALE_LABEL_KEY).toEqual({
      en: 'switchToEn',
      ja: 'switchToJa',
      vi: 'switchToVi',
    });
  });

  it('builds localized hrefs preserving path, query, and hash', () => {
    expect(buildLocaleHref('en', '/glossary', 'term=g1', '#furlong')).toBe(
      '/glossary?term=g1#furlong',
    );
    expect(buildLocaleHref('ja', '/glossary', 'term=g1', '#furlong')).toBe(
      '/ja/glossary?term=g1#furlong',
    );
    expect(buildLocaleHref('vi', '/', '', '')).toBe('/vi');
    expect(buildLocaleHref('en', '/', 'country=JP', '#how-to-buy')).toBe(
      '/?country=JP#how-to-buy',
    );
  });

  it('clamps popover coordinates inside narrow 320px viewports', () => {
    // Near right edge on 320px viewport
    const posRight = computePopoverPosition(
      { top: 18, right: 248, bottom: 62, left: 176 },
      200,
      320,
      640,
    );
    expect(posRight.left).toBeGreaterThanOrEqual(8);
    expect(posRight.left + 200).toBeLessThanOrEqual(312);
    expect(posRight.top).toBe(68);

    // Very narrow or left-shifted trigger
    const posLeft = computePopoverPosition(
      { top: 18, right: 80, bottom: 62, left: 8 },
      200,
      320,
      640,
    );
    expect(posLeft.left).toBe(8);
    expect(posLeft.left + 200).toBeLessThanOrEqual(312);

    // Desktop right-aligned directly under trigger
    const posDesktop = computePopoverPosition(
      { top: 20, right: 1380, bottom: 64, left: 1300 },
      200,
      1440,
      900,
    );
    expect(posDesktop.left).toBe(1180);
    expect(posDesktop.top).toBe(70);
  });

  it('renders LocaleSwitch once without Suspense or useSearchParams (M13)', () => {
    const source = readFileSync(path.resolve(process.cwd(), 'src/ui/locale-switch.tsx'), 'utf8');
    expect(source).not.toContain('useSearchParams');
    expect(source).not.toContain('Suspense');
    expect(source).toContain('useSyncExternalStore');
    expect(source).toContain('initialSearch');
  });
});
