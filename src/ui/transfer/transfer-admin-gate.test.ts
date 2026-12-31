import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { AdminOrderDetail, AdminSettingsSnapshot } from '@/modules/admin';
import { OrderTicketsSection } from '@/ui/admin/order-detail-sections';
import { SettingsForm } from '@/ui/admin/settings-form';
import { GateResultOverlay } from '@/ui/gate/gate-result-overlay';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/admin/_actions/settings-actions', () => ({
  saveSettingsAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makeAdminOrder(overrides: Partial<AdminOrderDetail['tickets'][number]> = {}): AdminOrderDetail {
  return {
    id: 1, code: 'RR2027001', status: 'paid', currency: 'USD', totalMinor: 15000, addOnsMinor: 0,
    taxRateBps: 600, locale: 'en', expiresAt: new Date(), extensions: 0, createdAt: new Date(),
    buyer: { id: 'buyer-1', name: 'Alice Buyer', email: 'alice@example.com' },
    raceDay: {
      id: 1, slug: 'churchill-2027-05-01', onDate: '2027-05-01',
      firstRaceAt: new Date('2027-05-01T14:30:00Z'), status: 'on_sale',
      venueNameEn: 'Churchill Downs', venueNameJa: null, venueTimezone: 'America/Kentucky/Louisville',
    },
    tickets: [{
      id: 10, code: 'T23456789NEW', status: 'valid', holderId: 'holder-2', holderName: 'Bob Holder',
      latestTransferStatus: 'accepted', standCode: 'main', standKind: 'reserved', row: 'A', number: 1,
      priceMinor: 15000, usedAt: null, cancelledAt: null, createdAt: new Date(),
      admittedGate: null, admittedAt: null, admittedStaffName: null,
      ...overrides,
    }],
    addOns: [], payments: [], refunds: [], invoices: [], checkIns: [], timeline: [],
    refundPreview: {
      canRefund: true, alreadyRefunded: false, amountMinor: 15000, currency: 'USD',
      validTicketCount: 1, usedTicketCount: 0, activeAddOnCount: 0, includesAddOns: false,
    },
  };
}

describe('Admin order detail transfer visibility', () => {
  it.each([
    ['en', 'Current holder: Bob Holder', 'Transferred'],
    ['ja', '現在の保有者：Bob Holder', '譲渡済み'],
    ['vi', 'Người đang giữ vé: Bob Holder', 'Đã chuyển'],
  ] as const)('shows current holder and transfer status in %s', async (locale, holderText, transferText) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(Provider, { locale, messages, timeZone: 'UTC' },
        createElement(OrderTicketsSection, { order: makeAdminOrder() }),
      ),
    );
    expect(html).toContain(holderText);
    expect(html).toContain(transferText);
  });

  it('shows deleted account when holder was deleted and pending status for waiting transfer', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(OrderTicketsSection, {
          order: makeAdminOrder({ holderId: null, holderName: null, latestTransferStatus: 'cancelled_by_system' }),
        }),
      ),
    );
    expect(html).toContain('Current holder: Deleted account');
    expect(html).toContain('Closed by system');
  });

  it('renders transferExpiryHours input in SettingsForm', async () => {
    const messages = await loadMessages('en');
    const snapshot: AdminSettingsSnapshot = {
      version: 1,
      values: {
        holdMinutes: 10, holdExtensions: 2, ticketsPerDay: 6, salesCloseMinutes: 60,
        transferExpiryHours: 48,
        waitlistOfferMinutes: 30, ballotClaimHours: 48, maxAlertsPerUser: 50, refundFullHours: 168, refundPartialHours: 48, refundPartialBps: 5000,
      },
    };
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(SettingsForm, { initial: snapshot }),
      ),
    );
    expect(html).toContain('id="setting-transfer-expiry-hours"');
    expect(html).toContain('name="transferExpiryHours"');
    expect(html).toContain('value="48"');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(SettingsForm, { initial: snapshot, readOnly: true }),
      ),
    );
    expect(readOnlyHtml).toContain('<fieldset disabled=""');
    expect(readOnlyHtml).toContain('<legend class="sr-only">');
    expect(readOnlyHtml).not.toContain('type="submit"');
    expect(readOnlyHtml).not.toContain('aria-hidden="true">*');
    expect(readOnlyHtml).toContain('This action is turned off in demo mode.');
  });
});

describe('Gate TICKET_TRANSFER_PENDING answer', () => {
  it.each([
    ['en', 'take back the invite'],
    ['ja', '譲渡を取り消してもらう'],
    ['vi', 'thu hồi lời mời'],
  ] as const)('explains waiting transfer and next action in %s', async (locale, hint) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(Provider, { locale, messages, timeZone: 'UTC' },
        createElement(GateResultOverlay, {
          outcome: { status: 'INVALID', reason: 'TICKET_TRANSFER_PENDING' },
          authError: null, networkError: null, gateName: 'Main Gate',
          venueTimezone: 'Asia/Tokyo', mode: 'inline', resetHref: '/gate',
          retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
        }),
      ),
    );
    expect(html).toContain(hint);
  });
});
