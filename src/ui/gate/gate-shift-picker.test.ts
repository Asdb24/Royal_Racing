import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import type { OpenGateRaceDay } from '@/modules/gate';
import { GateShiftPicker } from './gate-shift-picker';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const OPEN_DAYS: OpenGateRaceDay[] = [{
  id: 10,
  slug: 'tokyo-2027-05-30',
  onDate: '2027-05-30',
  status: 'on_sale',
  venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場',
  venueTimezone: 'Asia/Tokyo',
  admittedCount: 3,
  totalTicketsCount: 20,
}];

describe('GateShiftPicker with no open gate', () => {
  const render = async (isDemo: boolean, locale: Locale = 'en') =>
    renderToStaticMarkup(
      createElement(
        Provider,
        { locale, messages: await loadMessages(locale), timeZone: 'UTC' },
        createElement(GateShiftPicker, { openDays: [], selectedSlug: '', selectedGate: '', closedWarning: false, isDemo }),
      ),
    );

  it('shows a demo visitor how to open a gate, and tells staff to ask an administrator', async () => {
    const demo = await render(true);
    expect(demo).toContain('href="/demo?next=/admin/race-days"');
    expect(demo).toContain('Open check-in gate');
    const staff = await render(false);
    expect(staff).not.toContain('/demo');
    expect(staff).toContain('Ask an administrator');
  });

  it.each(['ja', 'vi'] as const)('keeps a %s visitor in their language', async (locale) => {
    expect(await render(true, locale)).toContain(`href="/${locale}/demo?next=/${locale}/admin/race-days"`);
  });
});

describe('GateShiftPicker noValidate and error size token', () => {
  it('sets noValidate on the GET form while keeping pattern and using text-sm for the inline error', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'UTC' },
        createElement(GateShiftPicker, {
          openDays: OPEN_DAYS,
          selectedSlug: 'tokyo-2027-05-30',
          selectedGate: '   ',
          closedWarning: false,
          invalidGateWarning: true,
        }),
      ),
    );
    expect(html).toMatch(/<form[^>]*novalidate=""/i);
    expect(html).toContain('pattern=".*\\S.*"');
    expect(html).toMatch(/id="gate-shift-name-error"[^>]*class="[^"]*text-sm\b/);
    expect(html).not.toContain('text-[0.9rem]');
    expect(html).not.toContain('text-[max(16px,0.9rem)]');
  });
});
