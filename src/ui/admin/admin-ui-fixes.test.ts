import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { INITIAL_ADMIN_ACTION_STATE, type AdminActionState } from '@/app/[locale]/admin/_actions/types';
import { loadMessages } from '@/i18n/messages';
import type { AdminRaceDayDetail } from '@/modules/admin';
import type { AdminLotteryDetail } from '@/modules/ballot';
import type { PackageAdminDetail } from '@/modules/packages';
import { AdminSubmitButton } from './admin-submit-button';
import { CreateBallotForm } from './create-ballot-form';
import { AdminPackageCreateForm } from './packages/package-create-form';
import { AdminPackageDetailsForm } from './packages/package-details-form';
import { RaceDayBallotPanel } from './race-day-ballot-panel';
import { RaceDaySchedulePanel } from './race-day-schedule-panel';

let actionStateOverride: AdminActionState | null = null;
let formStatusPending = false;

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/admin/_actions/race-day-schedule-action', () => ({
  updateRaceDayScheduleAction: vi.fn(),
}));
vi.mock('@/app/[locale]/admin/_actions/package-actions', () => ({
  createPackageAction: vi.fn(),
  updatePackageAction: vi.fn(),
}));
vi.mock('@/app/[locale]/admin/_actions/ballot-actions', () => ({
  createLotteryAction: vi.fn(),
  drawLotteryAction: vi.fn(),
}));
vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    useFormStatus: () => ({ pending: formStatusPending, data: null, method: null, action: null }),
  };
});
vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useActionState: (_fn: unknown, init: AdminActionState) => [actionStateOverride ?? init, vi.fn(), false],
  };
});

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

async function renderEn(node: ReactNode): Promise<string> {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, node));
}

function makeRaceDay(overrides?: Partial<AdminRaceDayDetail>): AdminRaceDayDetail {
  const policy = { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 };
  return {
    id: 1,
    slug: 'tokyo-2027-05-30',
    onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T06:40:00Z'),
    timeEstimated: false,
    status: 'on_sale',
    dateStatus: 'confirmed',
    version: 1,
    gateOpen: false,
    finishBlockedBeforeStart: false,
    refundPolicy: policy,
    currentDefaultRefundPolicy: policy,
    salesCloseMinutes: 60,
    venueId: 1,
    venueSlug: 'tokyo',
    venueNameEn: 'Tokyo Racecourse',
    venueNameJa: '東京競馬場',
    country: 'JP',
    region: 'Tokyo',
    timezone: 'Asia/Tokyo',
    currency: 'JPY',
    activeOrderCount: 0,
    totalOrderCount: 0,
    stands: [
      {
        standId: 1,
        code: 'main',
        kind: 'reserved',
        covered: true,
        capacity: 180,
        priceMinor: 6000,
        soldCount: 0,
        heldCount: 0,
        freeCount: 180,
        currency: 'JPY',
        waitingCount: 0,
        offeredCount: 0,
      },
    ],
    races: [],
    allowedTransitions: ['closed'],
    onSaleBlockReasons: [],
    ...overrides,
  };
}

describe('AdminSubmitButton (C-04)', () => {
  it('uses SubmitButton danger variant with solid aria-disabled tokens when pending', async () => {
    formStatusPending = true;
    try {
      const html = await renderEn(
        createElement(AdminSubmitButton, {
          label: 'Confirm draw',
          pendingLabel: 'Drawing...',
          variant: 'danger',
        }),
      );
      expect(html).toContain('aria-disabled="true"');
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('aria-disabled:border-dashed');
      expect(html).toContain('aria-disabled:bg-mist');
      expect(html).toContain('aria-disabled:text-ink');
      expect(html).toContain('Drawing...');
    } finally {
      formStatusPending = false;
    }
  });
});

describe('RaceDaySchedulePanel (C-06)', () => {
  it('renders inline schedule-ack-sold-error and prepends it to aria-describedby when invalid', async () => {
    actionStateOverride = {
      ...INITIAL_ADMIN_ACTION_STATE,
      status: 'error',
      attemptId: 1,
      fieldErrors: { 'schedule-ack-sold': 'Tick the box to confirm notifying ticket holders.' },
      errors: [{ fieldId: 'schedule-ack-sold', message: 'Tick the box to confirm notifying ticket holders.' }],
    };
    try {
      const html = await renderEn(
        createElement(RaceDaySchedulePanel, {
          day: makeRaceDay(),
          soldTicketCount: 5,
          isDemoAdmin: false,
          locale: 'en',
        }),
      );
      expect(html).toContain('id="schedule-ack-sold-error"');
      expect(html).toContain('Tick the box to confirm notifying ticket holders.');
      expect(html).toContain('aria-invalid="true"');
      expect(html).toContain(
        'aria-describedby="schedule-ack-sold-error schedule-sold-warning-title schedule-sold-warning-body"',
      );
    } finally {
      actionStateOverride = null;
    }
  });
});

describe('Admin package create form (C-09)', () => {
  const venues = [{ id: 1, nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場' }];
  const pkgErrors: AdminActionState = {
    ...INITIAL_ADMIN_ACTION_STATE,
    status: 'error',
    attemptId: 2,
    fieldErrors: {
      'pkg-name-en': 'English name is required.',
      'pkg-name-ja': 'Japanese name is required.',
      'pkg-name-vi': 'Vietnamese name is required.',
    },
    errors: [
      { fieldId: 'pkg-name-en', message: 'English name is required.' },
      { fieldId: 'pkg-name-ja', message: 'Japanese name is required.' },
      { fieldId: 'pkg-name-vi', message: 'Vietnamese name is required.' },
    ],
  };

  it('wires pkg-name-en, pkg-name-ja, pkg-name-vi errors in AdminPackageCreateForm', async () => {
    actionStateOverride = pkgErrors;
    try {
      const html = await renderEn(
        createElement(AdminPackageCreateForm, { venues, locale: 'en' }),
      );
      for (const id of ['pkg-name-en', 'pkg-name-ja', 'pkg-name-vi']) {
        expect(html).toContain(`id="${id}-error"`);
        expect(html).toMatch(new RegExp(`id="${id}"[^>]*aria-invalid="true"`));
        expect(html).toMatch(new RegExp(`id="${id}"[^>]*aria-describedby="${id}-error"`));
        expect(html).toMatch(new RegExp(`id="${id}"[^>]*border-2 border-finish`));
      }
      expect(html).toContain('Name (English): English name is required.');
    } finally {
      actionStateOverride = null;
    }
  });
});

describe('Admin package details form (C-09)', () => {
  const venues = [{ id: 1, nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場' }];
  const pkgErrors: AdminActionState = {
    ...INITIAL_ADMIN_ACTION_STATE,
    status: 'error',
    attemptId: 2,
    fieldErrors: {
      'pkg-name-en': 'English name is required.',
      'pkg-name-ja': 'Japanese name is required.',
      'pkg-name-vi': 'Vietnamese name is required.',
    },
    errors: [
      { fieldId: 'pkg-name-en', message: 'English name is required.' },
      { fieldId: 'pkg-name-ja', message: 'Japanese name is required.' },
      { fieldId: 'pkg-name-vi', message: 'Vietnamese name is required.' },
    ],
  };

  it('wires pkg-name-en, pkg-name-ja, pkg-name-vi errors in AdminPackageDetailsForm', async () => {
    actionStateOverride = pkgErrors;
    const pkg = {
      id: 1,
      slug: 'spring-pass',
      venueId: 1,
      nameEn: 'Spring Pass',
      nameJa: '春パス',
      nameVi: 'Vé mùa xuân',
      descriptionEn: '',
      descriptionJa: '',
      descriptionVi: '',
      discountBps: 1000,
      status: 'draft',
      version: 1,
      days: [],
    } as unknown as PackageAdminDetail;
    try {
      const html = await renderEn(
        createElement(AdminPackageDetailsForm, { pkg, venues, readOnly: false, locale: 'en' }),
      );
      for (const id of ['pkg-name-en', 'pkg-name-ja', 'pkg-name-vi']) {
        expect(html).toContain(`id="${id}-error"`);
        expect(html).toMatch(new RegExp(`id="${id}"[^>]*aria-invalid="true"`));
        expect(html).toMatch(new RegExp(`id="${id}"[^>]*aria-describedby="${id}-error"`));
        expect(html).toMatch(new RegExp(`id="${id}"[^>]*border-2 border-finish`));
      }
    } finally {
      actionStateOverride = null;
    }
  });
});

describe('Admin ballot timezone labels (C-12 & C-29)', () => {
  it('renders venue timezone + viewer timezone on admin ballot timestamps (C-12)', async () => {
    const lottery: AdminLotteryDetail = {
      id: 12,
      raceDayId: 1,
      status: 'completed',
      registrationOpensAt: new Date('2027-05-01T00:00:00Z'),
      registrationClosesAt: new Date('2027-05-10T09:00:00Z'),
      claimWindowHours: 48,
      claimEndsAt: new Date('2027-05-12T09:00:00Z'),
      seedCommitment: 'f'.repeat(64),
      seedRevealed: 'e'.repeat(64),
      entriesDigest: 'd'.repeat(64),
      drawnAt: new Date('2027-05-10T09:05:00Z'),
      isDemo: false,
      totalEntries: 4,
      totalRequestedTickets: 9,
      stands: [{ standId: 1, standCode: 'main', capacity: 180, entryCount: 4, requestedTickets: 9, winnerCount: 2, winningTickets: 4 }],
    };
    const html = await renderEn(
      createElement(RaceDayBallotPanel, {
        day: makeRaceDay({ timezone: 'Asia/Tokyo' }),
        lottery,
        demoBlocked: false,
        viewerIsDemo: false,
        defaultClaimHours: 48,
        now: new Date('2027-05-11T00:00:00Z'),
        locale: 'en',
      }),
    );
    expect(html).toContain('JST');
    expect(html).toContain('New York time:');
    expect(html).toContain('EDT');
  });

  it('computes separate timezone abbreviations for opens and closes across DST boundary (C-29)', async () => {
    const html = await renderEn(
      createElement(CreateBallotForm, {
        raceDayId: 1,
        slug: 'tokyo-2027-11-10',
        locale: 'en',
        defaultClaimHours: 48,
        defaultOpensAtIso: '2027-11-01T15:00:00Z',
        defaultClosesAtIso: '2027-11-10T15:00:00Z',
        state: INITIAL_ADMIN_ACTION_STATE,
        formAction: () => undefined,
      }),
    );
    expect(html).toContain('Entries open (EDT)');
    expect(html).toContain('Entries close (EST)');
  });
});
