import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { StandPicker } from './stand-picker';

vi.mock('@/i18n/navigation', () => ({
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => createElement('a', { href, ...rest }, children),
}));

const EN_MESSAGES = {
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/common.json'), 'utf8')),
  ...JSON.parse(readFileSync(path.resolve(process.cwd(), 'messages/en/race-day.json'), 'utf8')),
};

describe('StandPicker', () => {
  it('renders each stand name once, marks selected with non-color cues, and exposes children slot', () => {
    const IntlProvider = NextIntlClientProvider as ComponentType<
      Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
    >;
    const stands = [
      {
        code: 'bend' as const,
        label: 'Bend stand',
        priceText: '$45',
        typeText: 'Reserved seat',
        capacityText: '180 seats',
        roofText: 'Open air',
        viewText: 'Clear view of the field leaving the final turn',
      },
      {
        code: 'main' as const,
        label: 'Main stand',
        priceText: '$120',
        typeText: 'Reserved seat',
        capacityText: '180 seats',
        roofText: 'Covered',
        viewText: 'Broad view across the whole course',
      },
    ];

    const html = renderToStaticMarkup(
      createElement(
        IntlProvider,
        { locale: 'en', messages: EN_MESSAGES, timeZone: 'America/New_York' },
        createElement(
          StandPicker,
          {
            stands,
            surfaces: ['dirt', 'turf'],
            direction: 'left',
            venueSlug: 'churchill-downs',
            selected: 'main',
            onSelect: vi.fn(),
            hrefFor: (code) => `#stand-${code}`,
            selectedLabel: 'Selected',
            listAriaLabel: 'Choose a stand',
            seatMapSlotLabel: 'Seat map',
          },
          createElement('div', { id: 'phase3-seat-map' }, 'Seat map slot'),
        ),
      ),
    );

    const visibleBend = html.match(/<span[^>]*>Bend stand<\/span>/g) ?? [];
    const visibleMain = html.match(/<span[^>]*>Main stand<\/span>/g) ?? [];
    expect(visibleBend.length).toBe(1);
    expect(visibleMain.length).toBe(1);
    expect(html).not.toContain('aria-label="Stands along the homestretch"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Selected');
    expect(html).toContain('id="phase3-seat-map"');
  });
});
