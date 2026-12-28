import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/i18n/navigation', () => ({
  Link: () => null,
}));

import { resolveTermButtonLabel } from './term';

const formatExplain = (visibleText: string) => `Explain ${visibleText}`;

describe('resolveTermButtonLabel (WCAG 2.5.3 Label in Name)', () => {
  it('uses glossary label when children is omitted', () => {
    expect(resolveTermButtonLabel('G1', undefined, formatExplain)).toEqual({
      ariaLabel: 'Explain G1',
      srOnlySuffix: null,
    });
  });

  it('includes visible string children when it differs from the glossary label', () => {
    const resolved = resolveTermButtonLabel('G1', 'Grade 1', formatExplain);
    expect(resolved.ariaLabel).toContain('Grade 1');
    expect(resolved.srOnlySuffix).toBeNull();
  });

  it('extracts text from nested JSX children', () => {
    const child = createElement('span', null, '10 ', createElement('strong', null, 'furlongs'));
    const resolved = resolveTermButtonLabel('furlong', child, formatExplain);
    expect(resolved.ariaLabel).toBe('Explain 10 furlongs');
    expect(resolved.srOnlySuffix).toBeNull();
  });

  it('falls back to sr-only suffix when children text cannot be statically extracted', () => {
    const Custom = () => createElement('span', null, 'Dynamic');
    const resolved = resolveTermButtonLabel('g1', createElement(Custom), formatExplain);
    expect(resolved.ariaLabel).toBeUndefined();
    expect(resolved.srOnlySuffix).toBeTruthy();
  });
});

describe('beginner-friendly Term explanations', () => {
  const jargonChecks: Record<'en' | 'ja' | 'vi', RegExp[]> = {
    en: [/\bstakes\b/i, /\bgraded\b/i, /\bpost position\b/i],
    ja: [/重賞/],
    vi: [/phân hạng/i],
  };

  it.each(['en', 'ja', 'vi'] as const)(
    'contains no unexplained racing jargon in %s common.term.terms.*.short',
    (locale) => {
      const filePath = path.resolve(process.cwd(), 'messages', locale, 'common.json');
      const data = JSON.parse(readFileSync(filePath, 'utf8')) as {
        common: { term: { terms: Record<string, { label: string; short: string }> } };
      };
      for (const [key, entry] of Object.entries(data.common.term.terms)) {
        for (const pattern of jargonChecks[locale]) {
          expect(
            pattern.test(entry.short),
            `${locale} term "${key}" short contains jargon (${pattern}): "${entry.short}"`,
          ).toBe(false);
        }
      }
    },
  );
});
