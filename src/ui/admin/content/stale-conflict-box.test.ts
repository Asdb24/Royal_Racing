import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { StaleConflictBox } from './stale-conflict-box';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const LONG_URL =
  'https://www.jra.go.jp/datafile/seiseki/g1/derby/result/2027/very-long-unbroken-segment-for-320px-reflow-test';

describe('StaleConflictBox 320px reflow hardening', () => {
  it('applies min-w-0 and anywhere wrapping for long unbroken URLs while keeping heading focus target', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'UTC' },
        createElement(StaleConflictBox, {
          latestValues: [{ label: 'Source URL', value: LONG_URL }],
          reloadHref: '/admin/horses/deep-impact',
        }),
      ),
    );
    expect(html).toMatch(/role="region"[^>]*class="[^"]*min-w-0/);
    expect(html).toMatch(/<dl[^>]*class="[^"]*min-w-0/);
    expect(html).toMatch(/<div[^>]*class="[^"]*min-w-0[^"]*flex/);
    expect(html).toMatch(/<dt[^>]*class="[^"]*min-w-0/);
    expect(html).toMatch(/<dd[^>]*class="[^"]*min-w-0[^"]*\[overflow-wrap:anywhere\]/);
    expect(html).toMatch(/id="stale-conflict-heading"[^>]*tabindex="-1"/);
    expect(html).toContain('href="/admin/horses/deep-impact"');
    expect(html).toContain(LONG_URL);
  });
});
