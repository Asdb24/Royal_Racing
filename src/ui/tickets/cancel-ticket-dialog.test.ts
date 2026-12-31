import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import { ReturnTicketForm } from '@/ui/transfer/return-ticket-form';
import { SendTransferDialog } from '@/ui/transfer/send-transfer-dialog';
import { SendTransferForm } from '@/ui/transfer/send-transfer-form';
import { CancelTicketDialog } from './cancel-ticket-dialog';
import { CancelTicketPageView } from './cancel-ticket-page-view';

const actionStateMock = vi.hoisted(() => ({ pending: false }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useActionState: (action: unknown, initial: unknown) => [initial, action, actionStateMock.pending],
  };
});

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/tickets/actions', () => ({
  cancelTicketAction: vi.fn(),
}));
vi.mock('@/app/[locale]/tickets/transfer-actions', () => ({
  createTransferAction: vi.fn(),
  returnTicketAction: vi.fn(),
}));

afterEach(() => {
  actionStateMock.pending = false;
});

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makeTicket(overrides: Partial<EnrichedTicketItem> = {}): EnrichedTicketItem {
  return {
    id: 10, code: 'T23456789ABC', status: 'valid', qrVersion: 1, qrPayload: 'RR1.sig',
    orderCode: 'RRTEST0001', orderStatus: 'paid', currency: 'USD', priceMinor: 15000,
    raceDayId: 1, raceDaySlug: 'churchill-downs-2027-05-01', raceDayStatus: 'on_sale',
    onDate: '2027-05-01', firstRaceAt: new Date('2027-05-01T14:30:00Z'),
    venueNameEn: 'Churchill Downs', venueNameJa: 'チャーチルダウンズ競馬場',
    venueRegion: 'Kentucky', venueTimezone: 'America/Kentucky/Louisville',
    venueSlug: 'churchill-downs', venueSurface: ['dirt'], venueDirection: 'left',
    raceNameEn: 'Kentucky Derby', raceNameJa: 'ケンタッキーダービー',
    standCode: 'main', standKind: 'reserved', row: 'E', number: 9, seatLabel: 'E9',
    usedAt: null, cancelledAt: null, isLastValidTicket: true, activeAddOnsMinor: 0,
    partialBeforeHours: 48, qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    invoiceNumbers: ['RR-2026-000001'], invoiceLinks: [{ number: 'RR-2026-000001', kind: 'invoice' }],
    refundQuote: { allowed: true, amountMinor: 15000, bps: 10000 },
    isOriginalBuyer: true, transferredFromName: null, pendingTransfer: null, canReturn: false,
    packageId: null, packageSlug: null, packageNameEn: null, packageNameJa: null, packageNameVi: null,
    ...overrides,
  };
}

async function renderWithIntl(locale: Locale, node: ReactNode): Promise<string> {
  const messages = await loadMessages(locale);
  return renderToStaticMarkup(
    createElement(Provider, { locale, messages, timeZone: 'America/New_York' }, node),
  );
}

describe('CancelTicketDialog pending state', () => {
  it.each([
    { locale: 'en' as const, pendingLabel: 'Cancelling...', keepLabel: 'Keep ticket' },
    { locale: 'ja' as const, pendingLabel: 'キャンセル中...', keepLabel: 'キャンセルしない' },
    { locale: 'vi' as const, pendingLabel: 'Đang huỷ...', keepLabel: 'Giữ lại vé' },
  ])('renders pendingLabel and aria-disabled Keep button without native disabled ($locale)', async ({ locale, pendingLabel, keepLabel }) => {
    actionStateMock.pending = true;
    const html = await renderWithIntl(
      locale,
      createElement(CancelTicketDialog, {
        ticket: makeTicket(),
        locale,
        onCancelled: vi.fn(),
      }),
    );
    expect(html).toContain(pendingLabel);
    expect(html).toContain('aria-describedby="cancel-summary-T23456789ABC cancel-refund-T23456789ABC cancel-release-T23456789ABC"');
    const submitMatch = html.match(/<button\b[^>]*type="submit"[^>]*>/);
    expect(submitMatch).not.toBeNull();
    expect(submitMatch![0]).toContain('aria-disabled="true"');
    expect(submitMatch![0]).toContain('aria-busy="true"');
    expect(submitMatch![0]).not.toMatch(/\sdisabled(?:=|\s|>)/);

    const keepMatch = html.match(new RegExp(`<button\\b[^>]*type="button"[^>]*>${keepLabel}</button>`));
    expect(keepMatch).not.toBeNull();
    expect(keepMatch![0]).toContain('aria-disabled="true"');
    expect(keepMatch![0]).not.toMatch(/\sdisabled(?:=|\s|>)/);
  });
});

describe('CancelTicketPageView submit button', () => {
  it('renders enabled SubmitButton without native disabled attribute', async () => {
    const html = await renderWithIntl(
      'en',
      createElement(CancelTicketPageView, {
        ticket: makeTicket(),
        locale: 'en',
        amountChanged: false,
        errorCode: null,
        formAction: async () => {},
      }),
    );
    const submitMatch = html.match(/<button\b[^>]*type="submit"[^>]*>/);
    expect(submitMatch).not.toBeNull();
    expect(submitMatch![0]).not.toMatch(/\sdisabled(?:=|\s|>)/);
  });
});

describe('SendTransferDialog heading focus target', () => {
  it('marks dialog heading h3 with data-dialog-heading and tabindex="-1"', async () => {
    const html = await renderWithIntl(
      'en',
      createElement(SendTransferDialog, {
        ticketCode: 'T23456789ABC',
        locale: 'en',
        viewerIsDemo: false,
        viewerEmailVerified: true,
      }),
    );
    const headingMatch = html.match(/<h3\b[^>]*id="send-transfer-title-T23456789ABC"[^>]*>/);
    expect(headingMatch).not.toBeNull();
    expect(headingMatch![0]).toContain('data-dialog-heading=""');
    expect(headingMatch![0]).toContain('tabindex="-1"');
  });
});

describe('Transfer dialog forms pending Keep button', () => {
  it('marks ReturnTicketForm and SendTransferForm Keep buttons aria-disabled without native disabled while pending', async () => {
    actionStateMock.pending = true;
    const returnHtml = await renderWithIntl(
      'en',
      createElement(ReturnTicketForm, {
        ticketCode: 'T23456789ABC',
        locale: 'en',
        onCancel: vi.fn(),
      }),
    );
    const sendHtml = await renderWithIntl(
      'en',
      createElement(SendTransferForm, {
        ticketCode: 'T23456789ABC',
        locale: 'en',
        viewerIsDemo: false,
        onCancel: vi.fn(),
      }),
    );

    for (const html of [returnHtml, sendHtml]) {
      const keepMatch = html.match(/<button\b[^>]*type="button"[^>]*>Keep ticket<\/button>/);
      expect(keepMatch).not.toBeNull();
      expect(keepMatch![0]).toContain('aria-disabled="true"');
      expect(keepMatch![0]).not.toMatch(/\sdisabled(?:=|\s|>)/);
    }
  });
});
