import fs from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { adminAuthError, isAdminAuthError } from '@/app/[locale]/admin/_actions/form-support';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { isValidSimulatorRef } from '@/app/[locale]/demo/should-show-reset-notice';
import { getDatasetMeta, type AdminOrderDetail, type CancelRaceDayPreview } from '@/modules/admin';
import { CancelRaceDayForm } from '@/ui/admin/cancel-race-day-form';
import { OrderInvoicesSection, OrderRefundsSection } from '@/ui/admin/order-detail-sections';
import { OrderRefundForm } from '@/ui/admin/order-refund-form';
import { UserRoleRow } from '@/ui/admin/user-role-row';
import { HorseForm } from '@/ui/admin/content/horse-form';
import { JockeyForm } from '@/ui/admin/content/jockey-form';
import { VenueEventForm } from '@/ui/admin/content/venue-event-form';
import { VenueForm } from '@/ui/admin/content/venue-form';
import { ImportWorkflow } from '@/ui/admin/imports/import-workflow';
import { DemoAdminBanner, DemoReadOnlyNotice, DemoResetNotice, DemoRolePicker } from '@/ui/demo';
import enCommon from '../../../messages/en/common.json';
import jaCommon from '../../../messages/ja/common.json';
import viCommon from '../../../messages/vi/common.json';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import enAccount from '../../../messages/en/account.json';
import jaAccount from '../../../messages/ja/account.json';
import viAccount from '../../../messages/vi/account.json';
import enCheckout from '../../../messages/en/checkout.json';
import jaCheckout from '../../../messages/ja/checkout.json';
import viCheckout from '../../../messages/vi/checkout.json';

const TEST_MESSAGES = {
  en: { ...enCommon, ...enAdmin, ...enAccount, ...enCheckout },
  ja: { ...jaCommon, ...jaAdmin, ...jaAccount, ...jaCheckout },
  vi: { ...viCommon, ...viAdmin, ...viAccount, ...viCheckout },
} as const;

vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: 'en' | 'ja' | 'vi'; namespace: string }) => {
    const root = TEST_MESSAGES[locale] ?? TEST_MESSAGES.en;
    const node = namespace.split('.').reduce<unknown>((acc, key) => (acc as Record<string, unknown>)[key], root);
    return createTranslator({ locale, messages: node as Record<string, never>, onError: (e) => { throw e; } });
  },
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: { href: string; children?: ReactNode }) =>
    createElement('a', { href, ...props }, children),
}));
vi.mock('@/app/[locale]/(account)/_actions/demo-actions', () => ({
  demoSignInAction: async () => ({ status: 'idle', error: null, message: '' }),
}));
vi.mock('@/app/[locale]/admin/_actions/refund-order-action', () => ({
  refundOrderAction: async () => INITIAL_ADMIN_ACTION_STATE,
}));
vi.mock('@/app/[locale]/admin/_actions/cancel-race-day-action', () => ({
  cancelRaceDayAction: async () => INITIAL_ADMIN_ACTION_STATE,
}));
vi.mock('@/app/[locale]/admin/_actions/content-venue-actions', () => ({
  createVenueAction: async () => INITIAL_ADMIN_ACTION_STATE,
  updateVenueAction: async () => INITIAL_ADMIN_ACTION_STATE,
  createVenueEventAction: async () => INITIAL_ADMIN_ACTION_STATE,
  updateVenueEventAction: async () => INITIAL_ADMIN_ACTION_STATE,
}));
vi.mock('@/app/[locale]/admin/_actions/content-catalog-actions', () => ({
  createHorseAction: async () => INITIAL_ADMIN_ACTION_STATE,
  updateHorseAction: async () => INITIAL_ADMIN_ACTION_STATE,
  createJockeyAction: async () => INITIAL_ADMIN_ACTION_STATE,
  updateJockeyAction: async () => INITIAL_ADMIN_ACTION_STATE,
}));
vi.mock('@/app/[locale]/admin/_actions/import-actions', () => ({
  previewImportAction: async () => ({ attemptId: 0, updatedAt: 0, phase: 'idle' }),
  commitImportAction: async () => ({ attemptId: 0, updatedAt: 0, phase: 'idle' }),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const ROOT = path.resolve(import.meta.dirname, '../../..');

function flattenStrings(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof obj === 'string') return { [prefix]: obj };
  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      Object.assign(out, flattenStrings(v, prefix ? `${prefix}.${k}` : k));
    }
  }
  return out;
}

function placeholders(template: string): string[] {
  return [...new Set([...template.matchAll(/\{(\w+)(?:\s*,|\s*\})/g)].map((m) => m[1]!))].sort();
}

async function renderWithLocale(locale: 'en' | 'ja' | 'vi', node: ReactNode): Promise<string> {
  const messages = await loadMessages(locale);
  return renderToStaticMarkup(
    createElement(Provider, { locale, messages, timeZone: 'UTC' }, node),
  );
}

const SAMPLE_ORDER: AdminOrderDetail = {
  id: 1,
  code: 'RR98765432',
  status: 'paid',
  currency: 'JPY',
  totalMinor: 10000,
  addOnsMinor: 0,
  taxRateBps: 1000,
  locale: 'en',
  expiresAt: new Date('2027-05-30T01:00:00Z'),
  extensions: 0,
  createdAt: new Date('2027-05-30T00:00:00Z'),
  buyer: { id: 'u1', name: 'Alice Real', email: '[redacted]' },
  raceDay: {
    id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T06:00:00Z'), status: 'on_sale',
    venueNameEn: 'Tokyo', venueNameJa: '東京', venueTimezone: 'Asia/Tokyo',
  },
  tickets: [],
  addOns: [],
  payments: [],
  refunds: [{
    id: 9, paymentId: 1, amountMinor: 1000, currency: 'JPY', reason: 'admin',
    status: 'failed', note: null, key: 'k1', attempt: 1, gatewayRef: null,
    succeededAt: null, lastFailedAt: null, createdAt: new Date('2027-05-30T02:00:00Z'),
  }],
  invoices: [{
    id: 5, number: 'RR-2027-000001', kind: 'invoice', totalMinor: 10000,
    currency: 'JPY', issuedAt: new Date('2027-05-30T00:05:00Z'),
  }],
  checkIns: [],
  timeline: [],
  refundPreview: {
    canRefund: false, alreadyRefunded: false, amountMinor: 0, currency: 'JPY',
    validTicketCount: 0, usedTicketCount: 0, activeAddOnCount: 0, includesAddOns: false,
  },
};

const SAMPLE_CANCEL_PREVIEW: CancelRaceDayPreview = {
  raceDay: {
    id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T06:00:00Z'), status: 'on_sale', gateOpen: false,
  },
  venue: { id: 1, nameEn: 'Tokyo', nameJa: '東京', timezone: 'Asia/Tokyo', currency: 'JPY' },
  pendingOrders: 0, refundableOrders: 1, refundableTickets: 1, activeAddOns: 0,
  totalsByCurrency: [{ currency: 'JPY', amountMinor: 10000, orderCount: 1, ticketCount: 1 }],
  canCancel: true, isResuming: false,
};

describe('DEMO_READ_ONLY error mapping and notice component (F2, F3)', () => {
  it('maps DEMO_READ_ONLY to a distinct plain sentence in en, ja, and vi', () => {
    expect(isAdminAuthError('DEMO_READ_ONLY')).toBe(true);
    expect(isAdminAuthError('FORBIDDEN')).toBe(true);
    expect(isAdminAuthError('UNAUTHENTICATED')).toBe(true);
    expect(isAdminAuthError('NOT_FOUND')).toBe(false);

    for (const bundle of [enAdmin.admin.shared, jaAdmin.admin.shared, viAdmin.admin.shared]) {
      const shared = bundle as Record<string, string>;
      expect(shared.demoReadOnly).toBeTruthy();
      expect(shared.demoReadOnly).not.toBe(shared.unauthorized);
      const tShared = (key: 'unauthenticated' | 'unauthorized' | 'demoReadOnly') => shared[key]!;
      const state = adminAuthError(INITIAL_ADMIN_ACTION_STATE, 'DEMO_READ_ONLY', tShared);
      expect(state.errors[0]?.message).toBe(shared.demoReadOnly);
    }
  });

  it('tells visitors that booking rules are view-only, in the banner and on the role card', () => {
    const cases = [
      [enAdmin, enCommon, 'booking rules', /view-only/, /\. /],
      [jaAdmin, jaCommon, '予約ルール', /閲覧のみ/, /。/],
      [viAdmin, viCommon, 'quy tắc đặt vé', /chỉ xem được/, /\. /],
    ] as const;
    for (const [admin, common, rules, viewOnly, sentenceEnd] of cases) {
      for (const text of [admin.admin.demoBanner.body, common.demo.roles.admin.description]) {
        const sentences = text.split(sentenceEnd).filter((s) => s.toLowerCase().includes(rules));
        expect(sentences).toHaveLength(1);
        expect(sentences[0]).toMatch(viewOnly);
      }
    }
  });

  it('renders DemoReadOnlyNotice for all scopes across three languages', async () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const scope of ['catalog', 'import', 'users', 'order', 'cancelRaceDay', 'resale', 'settings'] as const) {
        const html = renderToStaticMarkup(await DemoReadOnlyNotice({ locale, scope }));
        expect(html).toContain('role="region"');
        expect(html).toContain('border-field');
      }
    }
  });
});

describe('DemoRolePicker, DemoAdminBanner, DemoResetNotice (F1, F7, F8, F9, F10, F12, F33)', () => {
  it('keeps role="alert" mounted, uses a distinct h2, and wraps real-user confirm in one form', async () => {
    const pickerHtml = await renderWithLocale(
      'en',
      createElement(DemoRolePicker, {
        currentSession: { isDemo: false, name: 'Alice Real', email: 'alice@example.com' },
      }),
    );
    expect(pickerHtml).toContain('data-rr-form-error-summary=""');
    expect(pickerHtml).toContain('role="alert"');
    expect(pickerHtml).toContain('Choose a demo role');
    expect(pickerHtml).toContain('Alice Real');
    expect(pickerHtml).toContain('href="/account"');
    expect(pickerHtml).toContain('name="confirmReplace"');
    expect(pickerHtml).toContain('value="yes"');
    expect(pickerHtml.match(/<form\b/g)?.length).toBe(1);
    expect(pickerHtml.match(/name="role"/g)?.length).toBe(3);

    const src = fs.readFileSync(path.join(ROOT, 'src/ui/demo/demo-role-picker.tsx'), 'utf8');
    expect(src).toContain('isPending');
  });

  it('formats DemoAdminBanner timestamp without raw UTC and fixes DemoResetNotice copy and margins', async () => {
    const banner = renderToStaticMarkup(
      await DemoAdminBanner({ locale: 'en', lastResetAt: new Date('2027-05-30T03:00:00Z') }),
    );
    expect(banner).not.toContain(' UTC');
    expect(banner).toContain('gate');

    const resetEn = renderToStaticMarkup(await DemoResetNotice({ locale: 'en' }));
    const resetJa = renderToStaticMarkup(await DemoResetNotice({ locale: 'ja' }));
    expect(resetEn).toContain('Demo data was reset');
    expect(resetEn).toContain('w-[min(38rem,100%-36px)]');
    expect(resetJa).toContain('開催日程を見る');

    expect(isValidSimulatorRef('sim_42_RR23456789')).toBe(true);
    expect(isValidSimulatorRef('invalid')).toBe(false);
  });
});

describe('Read-only admin forms, protected orders, and blocked cancellation (F3, F4, F15)', () => {
  it('shows protected messages and hides PDF/recovery links for real customer orders', async () => {
    const refundHtml = await renderWithLocale(
      'en',
      createElement(OrderRefundForm, { order: SAMPLE_ORDER, demoProtected: true }),
    );
    expect(refundHtml).toContain(enAdmin.admin.orderDetail.refundDemoProtected);
    expect(refundHtml).not.toContain(enAdmin.admin.orderDetail.refundUnavailable);

    const invoiceHtml = await renderWithLocale(
      'en',
      createElement(OrderInvoicesSection, { order: SAMPLE_ORDER, demoProtected: true }),
    );
    expect(invoiceHtml).not.toContain('/api/invoices/');
    expect(invoiceHtml).toContain(enAdmin.admin.orderDetail.invoiceDemoProtected);

    const refundsHtml = await renderWithLocale(
      'en',
      createElement(OrderRefundsSection, { order: SAMPLE_ORDER, demoProtected: true }),
    );
    expect(refundsHtml).not.toContain('/admin/recovery');
  });

  it('hides cancel form when race day has active real orders', async () => {
    const html = await renderWithLocale(
      'en',
      createElement(CancelRaceDayForm, { preview: SAMPLE_CANCEL_PREVIEW, demoBlocked: true }),
    );
    expect(html).not.toContain('<form');
    expect(html).toContain(enAdmin.admin.cancelRaceDay.demoBlockedRealOrders);
  });

});

describe('Read-only catalog forms, import workflow, and user role rows (F3)', () => {
  it('locks catalog forms, import upload, and user role rows in demo read-only mode', async () => {
    const forms = [
      createElement(VenueForm, { readOnly: true }),
      createElement(VenueEventForm, { venueSlug: 'tokyo', readOnly: true }),
      createElement(HorseForm, { readOnly: true }),
      createElement(JockeyForm, { readOnly: true }),
    ];
    for (const form of forms) {
      const html = await renderWithLocale('en', form);
      expect(html).toContain('<fieldset disabled=""');
      expect(html).not.toContain('type="submit"');
      expect(html).toContain(enAdmin.admin.shared.demoReadOnly);
    }

    const importHtml = await renderWithLocale(
      'en',
      createElement(ImportWorkflow, {
        datasets: [getDatasetMeta('venues')],
        defaultSeason: '2027',
        readOnly: true,
      }),
    );
    expect(importHtml).not.toContain('type="file"');
    expect(importHtml).not.toContain('type="submit"');
    expect(importHtml).toContain('/api/admin/import/template?type=venues');

    const roleHtml = await renderWithLocale(
      'en',
      createElement(UserRoleRow, {
        user: {
          id: 'real-1', name: 'Alice', email: '[redacted]', emailVerified: true,
          role: 'customer', locale: 'en', createdAt: new Date('2027-05-01T00:00:00Z'),
        },
        isLastAdmin: false,
        readOnly: true,
        state: INITIAL_ADMIN_ACTION_STATE,
        formAction: () => {},
      }),
    );
    expect(roleHtml).not.toContain('<select');
    expect(roleHtml).not.toContain('<form');
    expect(roleHtml).toContain(enAdmin.admin.users.demoRoleLocked);
  });
});

describe('Translations, terminology, and docs hygiene (F13, F24, F25, F27, F28, F29, F32)', () => {
  it('keeps en/ja/vi parity, zero em dashes, and aligned terminology across updated files', () => {
    const sets = [
      ['common', enCommon, jaCommon, viCommon],
      ['admin', enAdmin, jaAdmin, viAdmin],
      ['account', enAccount, jaAccount, viAccount],
      ['checkout', enCheckout, jaCheckout, viCheckout],
    ] as const;

    for (const [name, en, ja, vi] of sets) {
      const enFlat = flattenStrings(en);
      const jaFlat = flattenStrings(ja);
      const viFlat = flattenStrings(vi);
      const enKeys = Object.keys(enFlat).sort();
      expect(Object.keys(jaFlat).sort(), `${name} ja keys`).toEqual(enKeys);
      expect(Object.keys(viFlat).sort(), `${name} vi keys`).toEqual(enKeys);
      for (const key of enKeys) {
        expect(placeholders(jaFlat[key]!), `${name}.${key} ja placeholders`).toEqual(placeholders(enFlat[key]!));
        expect(placeholders(viFlat[key]!), `${name}.${key} vi placeholders`).toEqual(placeholders(enFlat[key]!));
        expect(enFlat[key], `${name}.${key} en em-dash`).not.toContain('\u2014');
        expect(jaFlat[key], `${name}.${key} ja em-dash`).not.toContain('\u2014');
        expect(viFlat[key], `${name}.${key} vi em-dash`).not.toContain('\u2014');
      }
    }

    expect(jaCommon.demo.roles.customer.label).toBe('一般会員');
    expect(jaCommon.demo.roles.gate.label).toBe('入場係');
    expect(jaCommon.demo.roles.customer.description).toContain('請求書');
    expect(jaCommon.demo.roles.admin.description).toContain('CSV取込');
    expect(jaCommon.demo.roles.admin.description).toContain('実際のお客様');
    expect(viCommon.demo.roles.customer.description).toContain('dùng trong 24 giờ');
    expect(viCommon.demo.roles.customer.description).toContain('vé QR');
    expect(viCheckout.checkout.errors.DEMO_RESET_IN_PROGRESS).toBe(
      'Đợt làm mới dữ liệu demo hằng đêm đang chạy. Vui lòng chờ một phút rồi thử lại.',
    );
    expect(enAccount.account.profile.introDemo).toBeTruthy();

    for (const doc of ['README.md', 'docs/DEPLOY.md']) {
      const text = fs.readFileSync(path.join(ROOT, doc), 'utf8');
      expect(text, `${doc} em-dash`).not.toContain('\u2014');
    }
  });
});
