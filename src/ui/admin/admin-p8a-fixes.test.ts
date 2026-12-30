import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { contentErrorState } from '@/app/[locale]/admin/_actions/content-error-state';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { loadMessages } from '@/i18n/messages';
import { getDatasetMeta, type AdminRaceDayDetail, type CancelRaceDayPreview } from '@/modules/admin';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import { CancelRaceDayForm } from './cancel-race-day-form';
import { ContentCheckboxField } from './content/content-fields';
import { ImportWorkflow } from './imports/import-workflow';
import { RaceDayStatusPanel } from './race-day-status-panel';
import { UserRoleRow } from './user-role-row';

let actionStateOverride: unknown = null;

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useActionState: (_fn: unknown, init: unknown) => [actionStateOverride ?? init, vi.fn(), false],
  };
});

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

async function renderEn(node: ReactNode): Promise<string> {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, node));
}

describe('Phase 8A admin UI controls', () => {
  it('disables #import-season and avoids duplicate demoReadOnly notice in ImportWorkflow', async () => {
    const html = await renderEn(
      createElement(ImportWorkflow, { datasets: [getDatasetMeta('jra-graded')], defaultSeason: '2027', readOnly: true }),
    );
    expect(html).not.toContain(enAdmin.admin.shared.demoReadOnly);
    expect(html).toMatch(/id="import-season"[^>]*disabled=""/);
    expect(html).not.toMatch(/id="import-dataset"[^>]*disabled=""/);
  });

  it('hides duplicate demo notice in CancelRaceDayForm when showDemoNotice=false', async () => {
    const preview: CancelRaceDayPreview = {
      raceDay: { id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', status: 'on_sale', gateOpen: false, firstRaceAt: new Date('2027-05-30T06:00:00Z') },
      venue: { id: 1, nameEn: 'Tokyo', nameJa: '東京競馬場', timezone: 'Asia/Tokyo', currency: 'JPY' },
      isResuming: false, canCancel: true, pendingOrders: 0, refundableOrders: 1, refundableTickets: 1, activeAddOns: 0, totalsByCurrency: [],
    };
    const html = await renderEn(createElement(CancelRaceDayForm, { preview, demoBlocked: true, showDemoNotice: false }));
    expect(html).not.toContain(enAdmin.admin.cancelRaceDay.demoBlockedRealOrders);
  });

  it('adds disabled cursor styling on ContentCheckboxField', async () => {
    const html = await renderEn(
      createElement(ContentCheckboxField, { id: 'c', name: 'c', label: 'Opt', checked: false, onChange: () => undefined }),
    );
    expect(html).toContain('has-[:disabled]:cursor-not-allowed');
  });
});

describe('Phase 8A stale box and wording', () => {
  it('renders AdminStaleBox before the role select in UserRoleRow', async () => {
    const html = await renderEn(
      createElement(UserRoleRow, {
        user: { id: 'u1', name: 'Alice', email: 'a@example.com', emailVerified: true, role: 'customer', locale: 'en', createdAt: new Date('2027-01-01T00:00:00Z') },
        isLastAdmin: false,
        state: { ...INITIAL_ADMIN_ACTION_STATE, status: 'error', stale: true, latestValues: [{ label: 'Role', value: 'Admin' }] },
        formAction: () => undefined,
      }),
    );
    const staleIdx = html.indexOf('rr-stale-heading-');
    const selectIdx = html.indexOf('<select');
    expect(staleIdx).toBeGreaterThan(-1);
    expect(selectIdx).toBeGreaterThan(staleIdx);
    expect(html).toContain(enAdmin.admin.shared.staleHeading);
    expect(html).toContain('Admin');
  });

  it('omits fieldId for hidden venue_slug error while keeping localized label', () => {
    const t = createTranslator({ locale: 'en', messages: enAdmin.admin.content as unknown as Record<string, never>, onError: (e) => { throw e; } }) as unknown as (key: string, params?: Record<string, string | number>) => string;
    const state = contentErrorState(INITIAL_ADMIN_ACTION_STATE, { code: 'INVALID', fields: { venue_slug: { code: 'REQUIRED' } } }, 'event', {}, { shared: String, content: t }, () => []);
    expect(state.errors).toEqual([{ fieldLabel: enAdmin.admin.content.fields.venue_slug, message: t('validation.REQUIRED') }]);
  });
});

describe('Phase 8A stale status panel and copy', () => {
  it('renders AdminStaleBox in RaceDayStatusPanel when stale is true', async () => {
    actionStateOverride = {
      ...INITIAL_ADMIN_ACTION_STATE,
      status: 'error',
      stale: true,
      latestValues: [{ label: 'Status', value: 'Closed' }],
    };
    const policy = { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 };
    const day: AdminRaceDayDetail = {
      id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:00:00Z'),
      timeEstimated: false, status: 'on_sale', dateStatus: 'confirmed', version: 1, gateOpen: false,
      finishBlockedBeforeStart: false, refundPolicy: policy, currentDefaultRefundPolicy: policy,
      salesCloseMinutes: 60, venueId: 1, venueSlug: 'tokyo', venueNameEn: 'Tokyo', venueNameJa: '東京競馬場',
      country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', currency: 'JPY',
      activeOrderCount: 0, totalOrderCount: 0, stands: [], races: [],
      allowedTransitions: ['closed'], onSaleBlockReasons: [],
    };
    try {
      const html = await renderEn(createElement(RaceDayStatusPanel, { day }));
      expect(html).toContain('rr-stale-heading-');
      expect(html).toContain(enAdmin.admin.shared.staleHeading);
      expect(html).toContain('Closed');
    } finally {
      actionStateOverride = null;
    }
  });

  it('aligns admin wording across en and ja', () => {
    expect(jaAdmin.admin.import.viewSeasonLink).toBe('開催日程を確認');
    expect(enAdmin.admin.content.validation.INVALID_BOOL).toBe('Choose yes (true) or no (false).');
    expect(enAdmin.admin.import.adminConflictsIntro).toContain('tick "Allow overwriting');
    expect(enAdmin.admin.import.adminConflictsIntro).not.toContain('check "Allow overwriting');
  });
});
