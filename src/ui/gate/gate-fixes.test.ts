import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import enGate from '../../../messages/en/gate.json';
import enTickets from '../../../messages/en/tickets.json';
import jaAdmin from '../../../messages/ja/admin.json';
import jaGate from '../../../messages/ja/gate.json';
import jaTickets from '../../../messages/ja/tickets.json';
import viAdmin from '../../../messages/vi/admin.json';
import viGate from '../../../messages/vi/gate.json';
import viTickets from '../../../messages/vi/tickets.json';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import type { CheckInAuthError, CheckInTicketSummary, GateDayStats, OpenGateRaceDay } from '@/modules/gate';
import { GateCameraScanner } from './gate-camera-scanner';
import { createClientScanId, formatGateTime, isInvalidGateParam, pickScanId, shouldClearGateCode } from './gate-helpers';
import { GateResultOverlay } from './gate-result-overlay';
import { GateShiftHeader } from './gate-shift-header';
import { GateShiftPicker } from './gate-shift-picker';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const SAMPLE_TICKET: CheckInTicketSummary = {
  code: 'T23456789ABC', raceDayId: 10, raceDaySlug: 'tokyo-2027-05-30', onDate: '2027-05-30',
  venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', standCode: 'main',
  standKind: 'reserved', row: 'A', number: 12, seatLabel: 'A-12',
};

const SAMPLE_STATS: GateDayStats = {
  id: 10, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', status: 'on_sale', gateOpen: true,
  venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', venueTimezone: 'Asia/Tokyo',
  admittedCount: 3, totalTicketsCount: 20,
};

const OPEN_DAYS: OpenGateRaceDay[] = [{
  id: 10, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', status: 'on_sale',
  venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', venueTimezone: 'Asia/Tokyo',
  admittedCount: 3, totalTicketsCount: 20,
}];

function collectLeafKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return prefix ? [prefix] : [];
  return Object.entries(obj).flatMap(([k, v]) => collectLeafKeys(v, prefix ? `${prefix}.${k}` : k));
}

function viewerTpl(locale: Locale): (time: string) => string {
  const raw = {
    en: enGate.gate.result.fields.viewerTime,
    ja: jaGate.gate.result.fields.viewerTime,
    vi: viGate.gate.result.fields.viewerTime,
  }[locale];
  return (time: string) => raw.replace('{time}', time);
}

async function renderGate(locale: Locale, node: ReactNode): Promise<string> {
  const messages = await loadMessages(locale);
  return renderToStaticMarkup(createElement(Provider, { locale, messages, timeZone: 'UTC' }, node));
}

describe('gate-helpers', () => {
  it('shouldClearGateCode clears only ADMITTED, ALREADY_USED, WRONG_DAY without authError', () => {
    expect(shouldClearGateCode({ authError: null, outcome: { status: 'ADMITTED', ticket: SAMPLE_TICKET, gate: 'Gate A', checkedInAt: new Date(), deduplicated: false } })).toBe(true);
    expect(shouldClearGateCode({ authError: null, outcome: { status: 'ALREADY_USED', ticket: SAMPLE_TICKET, previousGate: 'Gate A', previousCheckedInAt: new Date() } })).toBe(true);
    expect(shouldClearGateCode({ authError: null, outcome: { status: 'WRONG_DAY', ticket: SAMPLE_TICKET } })).toBe(true);
    expect(shouldClearGateCode({ authError: null, outcome: { status: 'INVALID', reason: 'TICKET_NOT_FOUND' } })).toBe(false);
    expect(shouldClearGateCode({ authError: null, outcome: null })).toBe(false);
    const authErrors: CheckInAuthError[] = ['UNAUTHENTICATED', 'FORBIDDEN', 'REAL_TICKET_FORBIDDEN', 'GATE_NOT_OPEN', 'RACE_DAY_NOT_FOUND', 'INVALID_GATE', 'RATE_LIMITED'];
    for (const err of authErrors) {
      expect(shouldClearGateCode({ authError: err, outcome: { status: 'ADMITTED', ticket: SAMPLE_TICKET, gate: 'Gate A', checkedInAt: new Date(), deduplicated: false } }), err).toBe(false);
    }
  });

  it('formatGateTime renders readable abbreviations across en/ja/vi without raw IANA IDs', () => {
    const summer = new Date('2027-05-30T06:40:25Z');
    const winter = new Date('2027-01-15T06:40:25Z');

    const jaSame = formatGateTime(summer, 'ja', 'Asia/Tokyo', viewerTpl('ja'));
    expect(jaSame).toContain('JST');
    expect(jaSame).toContain('15:40:25');
    expect(jaSame).not.toContain('Asia/Tokyo');
    expect(jaSame).not.toContain('日本時間');

    const enSummer = formatGateTime(summer, 'en', 'Asia/Tokyo', viewerTpl('en'));
    expect(enSummer).toContain('JST');
    expect(enSummer).toContain('New York time:');
    expect(enSummer).toContain('EDT');
    expect(enSummer).not.toContain('Asia/Tokyo');

    expect(formatGateTime(winter, 'en', 'Asia/Tokyo', viewerTpl('en'))).toContain('EST');
    for (const loc of ['en', 'ja', 'vi'] as const) {
      const lv = formatGateTime(summer, loc, 'America/Kentucky/Louisville', viewerTpl(loc));
      expect(lv, loc).toContain('EDT');
      expect(lv, loc).not.toContain('America/Kentucky/Louisville');
    }
    expect(formatGateTime('not-a-date', 'en', 'Asia/Tokyo', viewerTpl('en'))).toBe('not-a-date');
    expect(formatGateTime(summer, 'en', 'Invalid/Timezone', viewerTpl('en'))).toBe(summer.toISOString());
  });

  it('repeats an unanswered scan only for the same ticket regardless of case', () => {
    const unanswered = { code: 'RR-ONE', scanId: 'scan-1' };
    expect(pickScanId(' RR-ONE ', 'scan-2', unanswered)).toBe('scan-1');
    expect(pickScanId('rr-one', 'scan-2', unanswered)).toBe('scan-1');
    expect(pickScanId('RR-TWO', 'scan-2', unanswered)).toBe('scan-2');
    expect(pickScanId('RR-ONE', 'scan-2', null)).toBe('scan-2');
  });

  it('createClientScanId returns unique non-empty strings and isInvalidGateParam detects blank query', () => {
    const a = createClientScanId();
    const b = createClientScanId();
    expect(a.length).toBeGreaterThan(8);
    expect(b.length).toBeGreaterThan(8);
    expect(a).not.toBe(b);
    expect(isInvalidGateParam('', '')).toBe(true);
    expect(isInvalidGateParam('   ', '')).toBe(true);
    expect(isInvalidGateParam('Main Gate', 'Main Gate')).toBe(false);
    expect(isInvalidGateParam(undefined, '')).toBe(false);
  });
});

it('GateShiftPicker handles invalidGateWarning and enforces non-blank pattern', async () => {
  const invalidHtml = await renderGate('en', createElement(GateShiftPicker, {
    openDays: OPEN_DAYS, selectedSlug: 'tokyo-2027-05-30', selectedGate: '', closedWarning: false, invalidGateWarning: true,
  }));
  expect(invalidHtml).toContain('pattern=".*\\S.*"');
  expect(invalidHtml).toContain('aria-invalid="true"');
  expect(invalidHtml).toContain('id="gate-shift-name-error"');
  expect(invalidHtml).toContain('role="alert"');
  expect(invalidHtml).toContain(enGate.gate.result.authError.INVALID_GATE);
  expect(invalidHtml).toContain('value=""');

  const validHtml = await renderGate('en', createElement(GateShiftPicker, {
    openDays: OPEN_DAYS, selectedSlug: 'tokyo-2027-05-30', selectedGate: 'Gate A', closedWarning: false, invalidGateWarning: false,
  }));
  expect(validHtml).not.toContain('aria-invalid="true"');
  expect(validHtml).not.toContain('id="gate-shift-name-error"');
  expect(validHtml).toContain('value="Gate A"');
});

it('GateCameraScanner keeps alert error element and polite status mounted', async () => {
  const html = await renderGate('en', createElement(GateCameraScanner, {
    disabled: false, onDecoded: () => undefined, onFallbackToManual: () => undefined,
  }));
  expect(html).toContain('role="status"');
  expect(html).toContain('aria-live="polite"');
  expect(html).toContain('id="gate-camera-error"');
  expect(html).toContain('role="alert"');
  expect(html).toContain('sr-only');
});

it('GateResultOverlay renders native dialog with ProperName on WRONG_DAY', async () => {
  const enHtml = await renderGate('en', createElement(GateResultOverlay, {
    outcome: { status: 'WRONG_DAY', ticket: SAMPLE_TICKET }, authError: null, networkError: null,
    gateName: 'Gate A', venueTimezone: 'Asia/Tokyo', mode: 'overlay', resetHref: '/gate',
    retrying: false, summaryText: 'Wrong race day', onDismiss: () => undefined, onRetry: () => undefined,
  }));
  expect(enHtml).toContain('<dialog');
  expect(enHtml).toContain('role="dialog"');
  expect(enHtml).toContain('aria-modal="true"');
  expect(enHtml).toContain('id="gate-result-summary"');
  expect(enHtml).toContain('Tokyo Racecourse');
  expect(enHtml).toContain('lang="ja"');
  expect(enHtml).toContain('東京競馬場');

  const viHtml = await renderGate('vi', createElement(GateResultOverlay, {
    outcome: { status: 'WRONG_DAY', ticket: SAMPLE_TICKET }, authError: null, networkError: null,
    gateName: 'Gate A', venueTimezone: 'Asia/Tokyo', mode: 'overlay', resetHref: '/vi/gate',
    retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
  }));
  expect(viHtml).toContain('東京競馬場');
  expect(viHtml).toContain('lang="ja"');
});

it('GateResultOverlay uses readable timezone on ADMITTED without raw IANA ID', async () => {
  const admittedHtml = await renderGate('en', createElement(GateResultOverlay, {
    outcome: { status: 'ADMITTED', ticket: SAMPLE_TICKET, gate: 'Gate A', checkedInAt: new Date('2027-05-30T06:40:25Z'), deduplicated: false },
    authError: null, networkError: null, gateName: 'Gate A', venueTimezone: 'America/Kentucky/Louisville',
    mode: 'overlay', resetHref: '/gate', retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
  }));
  expect(admittedHtml).toContain('EDT');
  expect(admittedHtml).not.toContain('America/Kentucky/Louisville');
});

it('GateShiftHeader renders ProperName in h1 and disables toggles when togglesDisabled is true', async () => {
  const html = await renderGate('en', createElement(GateShiftHeader, {
    stats: SAMPLE_STATS, gateName: 'Main Gate', soundOn: true, vibrateOn: false,
    togglesDisabled: true, onToggleSound: () => undefined, onToggleVibrate: () => undefined,
  }));
  expect(html).toContain('Tokyo Racecourse');
  expect(html).toContain('lang="ja"');
  expect(html).toContain('東京競馬場');
  expect(html.match(/<button[^>]*disabled=""/g)?.length).toBe(2);
  expect(html).not.toContain('disabled:opacity-60');
  expect(html).toContain('disabled:bg-mist');
  expect(html).toContain('disabled:text-muted');
});

it('GateResultOverlay heading keeps focus-visible outline instead of focus:outline-none (C-26)', async () => {
  const html = await renderGate('en', createElement(GateResultOverlay, {
    outcome: { status: 'ADMITTED', ticket: SAMPLE_TICKET, gate: 'Gate A', checkedInAt: new Date('2027-05-30T06:40:25Z'), deduplicated: false },
    authError: null, networkError: null, gateName: 'Gate A', venueTimezone: 'Asia/Tokyo',
    mode: 'overlay', resetHref: '/gate', retrying: false, onDismiss: () => undefined, onRetry: () => undefined,
  }));
  expect(html).not.toContain('focus:outline-none');
  expect(html).toContain('focus-visible:outline');
});

it('gate.json keeps en/ja/vi parity, removes unused keys, bans dashes/jargon, and aligns terms', () => {
  const enKeys = collectLeafKeys(enGate).sort();
  expect(collectLeafKeys(jaGate).sort()).toEqual(enKeys);
  expect(collectLeafKeys(viGate).sort()).toEqual(enKeys);
  expect(enKeys).not.toContain('gate.heading');
  expect(enKeys).not.toContain('gate.camera.switching');

  for (const [loc, data] of [['en', enGate], ['ja', jaGate], ['vi', viGate]] as const) {
    const raw = JSON.stringify(data);
    expect(raw, `${loc} em-dash`).not.toContain('\u2014');
    expect(raw, `${loc} en-dash`).not.toContain('\u2013');
    for (const banned of ['Your time', 'Yours:', 'Giờ của bạn', 'あなたの時間', '日本：']) {
      expect(raw, `${loc} banned ${banned}`).not.toContain(banned);
    }
  }

  expect(enGate.gate.stands.standing).toBe(enAdmin.admin.stands.standing);
  expect(enGate.gate.result.fields.generalAdmission).toBe(enTickets.tickets.generalAdmission);
  expect(jaGate.gate.stands.bend).toBe(jaAdmin.admin.stands.bend);
  expect(jaGate.gate.stands.finish).toBe(jaAdmin.admin.stands.finish);
  expect(jaGate.gate.stands.standing).toBe(jaAdmin.admin.stands.standing);
  expect(jaGate.gate.result.fields.generalAdmission).toBe(jaTickets.tickets.generalAdmission);
  expect(jaGate.gate.result.authError.FORBIDDEN).toContain('入場係');
  expect(viGate.gate.stands.bend).toBe(viAdmin.admin.stands.bend);
  expect(viGate.gate.stands.standing).toBe(viAdmin.admin.stands.standing);
  expect(viGate.gate.result.fields.generalAdmission).toBe(viTickets.tickets.generalAdmission);
  expect(viGate.gate.result.authError.FORBIDDEN).toContain('nhân viên soát vé');
});
