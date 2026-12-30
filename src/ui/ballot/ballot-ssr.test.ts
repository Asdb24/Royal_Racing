import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import type { AdminRaceDayDetail } from '@/modules/admin';
import {
  computeBallotDraw,
  sha256Hex,
  verifyBallotProof,
  type AdminLotteryDetail,
  type BallotProof,
  type PublicLotterySummary,
  type UserBallotEntrySummary,
} from '@/modules/ballot';
import { RaceDayBallotPanel as AdminRaceDayBallotPanel } from '@/ui/admin/race-day-ballot-panel';
import {
  BallotMyEntriesSection,
  BallotProofDetails,
  BallotProofVerifier,
  BallotWinnerClaimBanner,
  RaceDayBallotPanel,
} from './index';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [k: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/ballot/actions', () => ({
  submitBallotEntryAction: vi.fn(),
  withdrawBallotEntryAction: vi.fn(),
}));
vi.mock('@/app/[locale]/admin/_actions/ballot-actions', () => ({
  createLotteryAction: vi.fn(),
  drawLotteryAction: vi.fn(),
}));

function loadMessages(locale: 'en' | 'ja' | 'vi') {
  const read = (group: string) =>
    JSON.parse(readFileSync(path.resolve(process.cwd(), `messages/${locale}/${group}.json`), 'utf8'));
  return { ...read('common'), ...read('ballot'), ...read('admin') };
}

const MESSAGES = { en: loadMessages('en'), ja: loadMessages('ja'), vi: loadMessages('vi') };

function renderLocale(locale: 'en' | 'ja' | 'vi', node: ReactNode): string {
  const IntlProvider = NextIntlClientProvider as ComponentType<
    Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
  >;
  return renderToStaticMarkup(
    createElement(IntlProvider, { locale, messages: MESSAGES[locale], timeZone: 'UTC' }, node),
  );
}

const SAMPLE_LOTTERY: PublicLotterySummary = {
  id: 12,
  raceDayId: 7,
  raceDaySlug: 'tokyo-2027-05-30',
  onDate: '2027-05-30',
  firstRaceAt: new Date('2027-05-30T06:40:00Z'),
  venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場',
  status: 'open',
  registrationOpensAt: new Date('2027-05-01T00:00:00Z'),
  registrationClosesAt: new Date('2027-05-10T09:00:00Z'),
  claimWindowHours: 48,
  claimEndsAt: null,
  seedCommitment: 'a'.repeat(64),
  hasProof: false,
  isDemo: false,
  viewerEntry: null,
};

const STANDS = [
  { standId: 1, label: 'Main stand', priceMinor: 6000, currency: 'JPY' as const, capacity: 180 },
  { standId: 2, label: 'Finish stand', priceMinor: 8000, currency: 'JPY' as const, capacity: 180 },
];

function sampleProof(): BallotProof {
  const seed = 'b'.repeat(64);
  const entries = [
    { id: 101, standId: 1, quantity: 2, createdAtMs: 1_800_000_000_000 },
    { id: 102, standId: 1, quantity: 1, createdAtMs: 1_800_000_001_000 },
  ];
  const draw = computeBallotDraw({
    lotteryId: 12,
    seedSecret: seed,
    entries,
    standCapacities: new Map([[1, 2]]),
  });
  return {
    lotteryId: 12,
    raceDayId: 7,
    raceDaySlug: 'tokyo-2027-05-30',
    status: 'completed',
    seedCommitment: sha256Hex(seed),
    seedRevealed: seed,
    entriesDigest: draw.entriesDigest,
    drawnAt: '2027-05-10T09:05:00.000Z',
    claimEndsAt: '2027-05-12T09:05:00.000Z',
    stands: [{ standId: 1, standCode: 'main', standCapacity: 2 }],
    entries: draw.results.map((r) => ({
      entryId: r.id,
      standId: r.standId,
      standCode: 'main',
      quantity: r.quantity,
      createdAtMs: entries.find((e) => e.id === r.id)!.createdAtMs,
      drawRank: r.drawRank,
      result: r.result,
    })),
  };
}

it.each(['en', 'ja', 'vi'] as const)('renders open ballot panel with form, free notice, and no raw keys (%s)', (locale) => {
    const html = renderLocale(
      locale,
      createElement(RaceDayBallotPanel, {
        ballot: SAMPLE_LOTTERY,
        slug: 'tokyo-2027-05-30',
        locale,
        stands: STANDS,
        maxTickets: 6,
        viewerState: 'verified',
        viewerIsDemo: false,
      }),
    );
    expect(html).toContain('name="standId"');
    expect(html).toContain('name="quantity"');
    expect(html).toContain('48');
    expect(html).toContain('aaaaaaaaaaaaaaaa');
    expect(html).not.toMatch(/(?:ballot|common|admin|seats|packages|alerts|waitlist|transfer)\.[a-zA-Z0-9_.]+/);
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it('explains demo mismatch right next to the closed action', () => {
    const html = renderLocale(
      'en',
      createElement(RaceDayBallotPanel, {
        ballot: SAMPLE_LOTTERY,
        slug: 'tokyo-2027-05-30',
        locale: 'en',
        stands: STANDS,
        maxTickets: 6,
        viewerState: 'verified',
        viewerIsDemo: true,
      }),
    );
    expect(html).toContain('demo visitor account cannot enter it');
    expect(html).not.toContain('name="standId"');
  });

  it('renders all My entries states including waiting, won with Pay now, lost, expired, withdrawn', () => {
    const now = new Date('2027-05-11T09:00:00Z');
    const base: Omit<UserBallotEntrySummary, 'entryId' | 'status' | 'claimExpiresAt' | 'lotteryStatus'> = {
      lotteryId: 12,
      raceDayId: 7,
      raceDaySlug: 'tokyo-2027-05-30',
      onDate: '2027-05-30',
      venueNameEn: 'Tokyo Racecourse',
      venueNameJa: '東京競馬場',
      standId: 1,
      standCode: 'main',
      quantity: 2,
      registrationClosesAt: new Date('2027-05-12T09:00:00Z'),
      createdAt: new Date('2027-05-02T09:00:00Z'),
      resolvedAt: null,
    };
    const entries: UserBallotEntrySummary[] = [
      { ...base, entryId: 1, status: 'submitted', lotteryStatus: 'open', claimExpiresAt: null },
      { ...base, entryId: 2, status: 'won', lotteryStatus: 'claim_window', claimExpiresAt: new Date('2027-05-12T12:30:00Z') },
      { ...base, entryId: 3, status: 'lost', lotteryStatus: 'completed', claimExpiresAt: null },
      { ...base, entryId: 4, status: 'expired', lotteryStatus: 'completed', claimExpiresAt: new Date('2027-05-10T09:00:00Z') },
      { ...base, entryId: 5, status: 'withdrawn', lotteryStatus: 'open', claimExpiresAt: null },
    ];
    const html = renderLocale(
      'en',
      createElement(BallotMyEntriesSection, {
        entries,
        standLabels: { main: 'Main stand' },
        pendingOrderCodeByEntryId: { 2: 'RR23456789' },
        signedIn: true,
        now,
        locale: 'en',
      }),
    );
    expect(html).toContain('Waiting for draw');
    expect(html).toContain('Withdraw entry');
    expect(html).toContain('Pay now');
    expect(html).toContain('/checkout/RR23456789');
    expect(html).toContain('1d 3h');
    expect(html).toContain('Not selected');
    expect(html).toContain('Window expired');
    expect(html).toContain('Withdrawn');
  });

  it('renders winner claim banner with remaining time and stand details', () => {
    const html = renderLocale(
      'en',
      createElement(BallotWinnerClaimBanner, {
        standName: 'Finish stand',
        quantity: 3,
        claimExpiresAt: new Date('2027-05-12T11:30:00Z'),
        now: new Date('2027-05-12T09:00:00Z'),
        locale: 'en',
      }),
    );
    expect(html).toContain('You won this ballot');
    expect(html).toContain('Finish stand');
    expect(html).toContain('2h 30m');
  });

  it('renders public proof page immediately without JS and contains zero PII', () => {
    const proof = sampleProof();
    const verdict = verifyBallotProof(proof);
    const html = renderLocale(
      'en',
      createElement(
        'div',
        null,
        createElement(BallotProofVerifier, { proof, serverVerdict: verdict }),
        createElement(BallotProofDetails, { proof, standLabels: { main: 'Main stand' } }),
      ),
    );
    expect(html).not.toContain('<button');
    expect(html).toContain('<noscript>');
    expect(html).toContain('Turn on JavaScript');
    expect(html).toContain('/api/ballots/12/proof');
    expect(html).toContain('Verified: calculation matches commitment');
    expect(html).toContain(proof.seedCommitment);
    expect(html).toContain(proof.seedRevealed);
    expect(html).toContain('#101');
    expect(html).not.toContain('seedSecretCiphertext');
    expect(html).not.toContain('@');
  });

  it('renders admin ballot panel with irreversible warnings and never shows secret seed before draw', () => {
    const day = {
      id: 7, slug: 'tokyo-2027-05-30', onDate: '2027-05-30',
      firstRaceAt: new Date('2027-05-30T06:40:00Z'), timezone: 'Asia/Tokyo',
      country: 'JP', currency: 'JPY', status: 'on_sale', version: 1,
      salesCloseMinutes: 60, gateOpen: false, totalOrderCount: 0, activeOrderCount: 0,
      venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', races: [],
      stands: [{ standId: 1, code: 'main', kind: 'reserved', covered: true, capacity: 180, priceMinor: 6000, soldCount: 0, heldCount: 0, freeCount: 180 }],
      allowedTransitions: [], onSaleBlockReasons: [], finishBlockedBeforeStart: false,
      refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
      currentDefaultRefundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    } as unknown as AdminRaceDayDetail;
    const lottery: AdminLotteryDetail = {
      id: 12,
      raceDayId: 7,
      status: 'open',
      registrationOpensAt: new Date('2027-05-01T00:00:00Z'),
      registrationClosesAt: new Date('2027-05-10T09:00:00Z'),
      claimWindowHours: 48,
      claimEndsAt: null,
      seedCommitment: 'f'.repeat(64),
      seedRevealed: null,
      entriesDigest: null,
      drawnAt: null,
      isDemo: false,
      totalEntries: 4,
      totalRequestedTickets: 9,
      stands: [{ standId: 1, standCode: 'main', capacity: 180, entryCount: 4, requestedTickets: 9, winnerCount: 0, winningTickets: 0 }],
    };

    const html = renderLocale(
      'en',
      createElement(AdminRaceDayBallotPanel, {
        day,
        lottery,
        demoBlocked: false,
        viewerIsDemo: false,
        defaultClaimHours: 48,
        now: new Date('2027-05-11T00:00:00Z'),
        locale: 'en',
      }),
    );
    expect(html).toContain('never shown before the draw runs');
    expect(html).toContain('Drawing cannot be undone');
    expect(html).toContain('Cancel race day and ballot');
    expect(html).not.toContain('seedSecretCiphertext');
  expect(html).toContain('role="group"');
  expect(html).toContain('tabindex="0"');
});

it('omits aria-label on commitment paragraph and localizes guest sign-in return URL', () => {
  const openHtml = renderLocale(
    'en',
    createElement(RaceDayBallotPanel, {
      ballot: SAMPLE_LOTTERY,
      slug: 'tokyo-2027-05-30',
      locale: 'en',
      stands: STANDS,
      maxTickets: 6,
      viewerState: 'verified',
      viewerIsDemo: false,
    }),
  );
  expect(openHtml).not.toContain('aria-label="Fairness fingerprint"');

  const jaGuestHtml = renderLocale(
    'ja',
    createElement(BallotMyEntriesSection, {
      entries: [],
      standLabels: { main: 'メインスタンド' },
      pendingOrderCodeByEntryId: {},
      signedIn: false,
      now: new Date('2027-05-11T09:00:00Z'),
      locale: 'ja',
    }),
  );
  expect(jaGuestHtml).toContain('/sign-in?next=%2Fja%2Fballot');
});

it('treats stale won entry past claimExpiresAt as expired and includes ?stand= on Pay now without hold', () => {
  const now = new Date('2027-05-13T09:00:00Z');
  const base: Omit<UserBallotEntrySummary, 'entryId' | 'status' | 'claimExpiresAt' | 'lotteryStatus'> = {
    lotteryId: 12,
    raceDayId: 7,
    raceDaySlug: 'tokyo-2027-05-30',
    onDate: '2027-05-30',
    venueNameEn: 'Tokyo Racecourse',
    venueNameJa: '東京競馬場',
    standId: 2,
    standCode: 'finish',
    quantity: 2,
    registrationClosesAt: new Date('2027-05-10T09:00:00Z'),
    createdAt: new Date('2027-05-02T09:00:00Z'),
    resolvedAt: new Date('2027-05-10T09:05:00Z'),
  };
  const html = renderLocale(
    'en',
    createElement(BallotMyEntriesSection, {
      entries: [
        { ...base, entryId: 10, status: 'won', lotteryStatus: 'claim_window', claimExpiresAt: new Date('2027-05-12T09:00:00Z') },
        { ...base, entryId: 11, status: 'won', lotteryStatus: 'claim_window', claimExpiresAt: new Date('2027-05-14T09:00:00Z') },
      ],
      standLabels: { finish: 'Finish stand' },
      pendingOrderCodeByEntryId: {},
      signedIn: true,
      now,
      locale: 'en',
    }),
  );
  expect(html).toContain('Window expired');
  expect(html).toContain('/race-days/tokyo-2027-05-30?stand=finish#seat-selection');
  expect(html).toContain('Select your seats first');
});

it('includes keyboard-scrollable regions and Check on your device heading on proof page', () => {
  const proof = sampleProof();
  const html = renderLocale(
    'en',
    createElement(
      'div',
      null,
      createElement(BallotProofVerifier, { proof, serverVerdict: verifyBallotProof(proof) }),
      createElement(BallotProofDetails, { proof, standLabels: { main: 'Main stand' } }),
    ),
  );
  expect(html).toContain('Check on your device');
  expect(html).toContain('Turn on JavaScript');
  expect(html).toContain('role="region"');
  expect(html).toContain('tabindex="0"');
});

it('displays dual venue and viewer timezone when venueTimezone is provided (C-12)', () => {
  const openHtml = renderLocale(
    'en',
    createElement(RaceDayBallotPanel, {
      ballot: SAMPLE_LOTTERY,
      slug: 'tokyo-2027-05-30',
      locale: 'en',
      stands: STANDS,
      maxTickets: 6,
      viewerState: 'verified',
      viewerIsDemo: false,
      venueTimezone: 'Asia/Tokyo',
    }),
  );
  expect(openHtml).toContain('JST');
  expect(openHtml).toContain('New York time:');
  expect(openHtml).toContain('EDT');

  const bannerHtml = renderLocale(
    'en',
    createElement(BallotWinnerClaimBanner, {
      standName: 'Finish stand',
      quantity: 3,
      claimExpiresAt: new Date('2027-05-12T11:30:00Z'),
      now: new Date('2027-05-12T09:00:00Z'),
      locale: 'en',
      venueTimezone: 'Asia/Tokyo',
    }),
  );
  expect(bannerHtml).toContain('JST');
  expect(bannerHtml).toContain('New York time:');
  expect(bannerHtml).toContain('EDT');
});

it('matches server verdict using verifyBallotProofInBrowser and exposes pending labels (C-24)', async () => {
  const { verifyBallotProofInBrowser } = await import('./verify-proof-client');
  const proof = sampleProof();
  const serverVerdict = verifyBallotProof(proof);
  const clientVerdict = await verifyBallotProofInBrowser(proof);
  expect(clientVerdict).toEqual(serverVerdict);
  expect(clientVerdict).toEqual({ valid: true });

  for (const locale of ['en', 'ja', 'vi'] as const) {
    const msgs = MESSAGES[locale] as { ballot: { actions: Record<string, string> } };
    expect(msgs.ballot.actions.submitting).toBeTruthy();
    expect(msgs.ballot.actions.withdrawing).toBeTruthy();
  }
});
