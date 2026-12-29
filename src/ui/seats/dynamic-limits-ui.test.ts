import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { BestSeatsPicker } from './best-seats-picker';
import { getSeatLabels } from './labels';
import { NoJsSeatForm } from './no-js-seat-form';
import { SeatSummaryPanel } from './seat-summary-panel';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const STAND_META = {
  code: 'finish' as const,
  kind: 'reserved' as const,
  name: 'Finish stand',
  description: '180 seats',
  priceMinor: 3000,
  currency: 'JPY' as const,
  covered: true,
  viewLabel: 'Finish line',
  freeCount: 10,
  wheelchairFreeCount: 0,
};

describe('S-2 & U-8 dynamic limits in UI and messages', () => {
  it('renders maxTickets=8 in BestSeatsPicker and NoJsSeatForm and holdMinutes=15 in SeatSummaryPanel', () => {
    const labels = getSeatLabels('en');
    const pickerHtml = renderToStaticMarkup(
      createElement(BestSeatsPicker, {
        stands: [STAND_META], currency: 'JPY', locale: 'en', labels: labels.bestSeats,
        maxTickets: 8, submitting: false, message: null, onSubmit: () => {},
      }),
    );
    expect(pickerHtml).toContain('value="8"');

    const noJsHtml = renderToStaticMarkup(
      createElement(NoJsSeatForm, {
        raceDayId: 1, slug: 'tokyo-2027-05-30', locale: 'en',
        stands: [{ ...STAND_META, code: 'standing', kind: 'general', freeCount: 12 }],
        standIdByCode: { standing: 1 },
        activeStand: { ...STAND_META, code: 'standing', kind: 'general', freeCount: 12 },
        seats: [], labels, maxTickets: 8,
        holdSeatsAction: async () => {}, holdGeneralAction: async () => {},
        basePath: '/race-days/tokyo-2027-05-30',
      } as ComponentProps<typeof NoJsSeatForm>),
    );
    expect(noJsHtml).toContain('value="8"');

    const summaryHtml = renderToStaticMarkup(
      createElement(SeatSummaryPanel, {
        selectedSeats: [], priceMinor: 3000, currency: 'JPY', maxSeats: 8, holdMinutes: 15,
        locale: 'en', labels: labels.booking, submitting: false, errorMessage: null, statusMessage: null,
        viewerState: 'verified', verifyHref: '/verify', onRemoveSeat: () => {}, onHold: () => {},
      }),
    );
    expect(summaryHtml).toContain('15 minutes');
  });

  it('removes hardcoded 10-minute hold strings from checkout, seats, help, and home messages in all 3 locales', async () => {
    const forbidden = /10\s*(?:phút|minutes?|-minute|分)/i;
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const ns of ['checkout', 'seats', 'help', 'home'] as const) {
        const raw = readFileSync(path.resolve(process.cwd(), `messages/${locale}/${ns}.json`), 'utf8');
        expect(raw, `${locale}/${ns}.json still contains hardcoded 10-minute hold copy`).not.toMatch(forbidden);
      }
      const messages = await loadMessages(locale);
      expect((messages.help as { stepsBody: string }).stepsBody).toContain('{minutes}');
    }
  });
});
