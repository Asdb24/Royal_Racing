import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { LocalGradeBadge } from './local-grade-badge';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [k: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const EN_MESSAGES = {
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/common.json'), 'utf8')),
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/season.json'), 'utf8')),
};

function renderBadge(localGrade: string): string {
  const IntlProvider = NextIntlClientProvider as ComponentType<
    Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
  >;
  return renderToStaticMarkup(
    createElement(
      IntlProvider,
      { locale: 'en', messages: EN_MESSAGES, timeZone: 'America/New_York' },
      createElement(LocalGradeBadge, { grade: null, localGrade, namespace: 'season' }),
    ),
  );
}

describe('LocalGradeBadge (M11)', () => {
  it('marks Japanese local grade text with lang="ja" in button and popover, and wires aria-controls', () => {
    const html = renderBadge('重賞');
    const langJaMatches = html.match(/<span lang="ja"(?:\s+class="[^"]*")?>重賞<\/span>/g) ?? [];
    expect(langJaMatches).toHaveLength(2);

    const popoverIdMatch = html.match(/id="(rr-lg-[^"]+)"/);
    expect(popoverIdMatch).not.toBeNull();
    expect(html).toContain(`aria-controls="${popoverIdMatch![1]}"`);
  });

  it('omits lang="ja" for ASCII local grades such as BG1', () => {
    const html = renderBadge('BG1');
    expect(html).not.toContain('lang="ja"');
    const popoverIdMatch = html.match(/id="(rr-lg-[^"]+)"/);
    expect(popoverIdMatch).not.toBeNull();
    expect(html).toContain(`aria-controls="${popoverIdMatch![1]}"`);
  });
});
