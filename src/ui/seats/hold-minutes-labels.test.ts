import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CountdownRail } from './countdown-rail';
import { HoldActionForm } from './hold-action-form';
import { formatLabel, getSeatLabels } from './labels';

const LOCALES = ['en', 'ja', 'vi'] as const;

describe('hold labels follow the configured minutes', () => {
  it.each([[1, 'Held 1 seat for 15 minutes.'], [3, 'Held 3 seats for 15 minutes.']])('fills minutes inside the English plural for %i', (count, expected) => {
    expect(formatLabel(getSeatLabels('en').booking.holdSuccessMinutes, { count, minutes: 15 })).toBe(expected);
  });

  it.each(LOCALES)('leaves no placeholder behind in %s', (locale) => {
    const labels = getSeatLabels(locale);
    for (const template of [labels.booking.holdSuccessMinutes, labels.holdBar.extendActionMinutes, labels.countdown.announceTwoMinMinutes]) {
      const text = formatLabel(template, { count: 2, minutes: 15 });
      expect(text).not.toMatch(/[{}#]/);
      expect(text).toContain('15');
    }
  });

  it('shows the real extension length on the countdown button', () => {
    const html = renderToStaticMarkup(
      createElement(CountdownRail, {
        expiresAt: '2027-05-01T10:01:00Z', serverTime: '2027-05-01T10:00:00Z', totalDurationSeconds: 900, extensionsLeft: 1,
        onExtend: () => {}, labels: getSeatLabels('en').countdown,
      }),
    );
    expect(html).toContain('Add 15 minutes');
  });
});

it('sends the order, language and return page when scripts are off', () => {
  const html = renderToStaticMarkup(
    createElement(HoldActionForm, {
      action: async () => {}, orderId: 42, locale: 'ja', returnTo: '/ja/season',
      disabled: false, running: false, onRun: () => {}, label: 'Extend',
    }),
  );
  expect(html).toContain('name="orderId" value="42"');
  expect(html).toContain('name="locale" value="ja"');
  expect(html).toContain('name="returnTo" value="/ja/season"');
  expect(html).toContain('type="submit"');
});
