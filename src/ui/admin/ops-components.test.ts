import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import { dateInZone, viewerTimeZone } from '@/lib/dates';
import { serializeExpectedTotals } from './cancel-race-day-form';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function readRel(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function opsSlice(admin: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(admin)) {
    if (key === 'content' || key === 'import') continue;
    out[key] = value;
  }
  return out;
}

function flattenStrings(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof obj === 'string') {
    out[prefix] = obj;
    return out;
  }
  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const next = prefix ? `${prefix}.${k}` : k;
      Object.assign(out, flattenStrings(v, next));
    }
  }
  return out;
}

function extractPlaceholders(template: string): string[] {
  const matches = template.matchAll(/\{(\w+)(?:\s*,|\s*\})/g);
  return [...new Set([...matches].map((m) => m[1]!))].sort();
}

const enFlat = flattenStrings(opsSlice(enAdmin.admin));
const jaFlat = flattenStrings(opsSlice(jaAdmin.admin));
const viFlat = flattenStrings(opsSlice(viAdmin.admin));

describe('ops admin.json parity and jargon checks', () => {
  it('keeps exact key and ICU placeholder parity across en, ja, and vi', () => {
    const enKeys = Object.keys(enFlat).sort();
    expect(Object.keys(jaFlat).sort()).toEqual(enKeys);
    expect(Object.keys(viFlat).sort()).toEqual(enKeys);

    for (const key of enKeys) {
      const enPh = extractPlaceholders(enFlat[key]!);
      expect(extractPlaceholders(jaFlat[key]!), `ja placeholder mismatch: ${key}`).toEqual(enPh);
      expect(extractPlaceholders(viFlat[key]!), `vi placeholder mismatch: ${key}`).toEqual(enPh);
    }
  });

  it('removes unused keys and avoids em-dash or internal CLI/dead-job jargon', () => {
    const removed = [
      'settings.versionLabel',
      'raceDayDetail.statusVersionLabel',
      'raceDayDetail.heading',
      'orderDetail.refundAmountUpdatedNotice',
      'users.table.action',
    ];
    for (const key of removed) {
      expect(Object.hasOwn(enFlat, key), `en should drop ${key}`).toBe(false);
      expect(Object.hasOwn(jaFlat, key), `ja should drop ${key}`).toBe(false);
      expect(Object.hasOwn(viFlat, key), `vi should drop ${key}`).toBe(false);
    }

    for (const [loc, flat] of [['en', enFlat], ['ja', jaFlat], ['vi', viFlat]] as const) {
      for (const [key, value] of Object.entries(flat)) {
        expect(value, `${loc}.${key} contains em-dash`).not.toContain('\u2014');
        expect(value, `${loc}.${key} leaks admin:grant`).not.toContain('admin:grant');
        expect(value, `${loc}.${key} leaks CLI`).not.toMatch(/\bCLI\b/i);
        expect(value, `${loc}.${key} leaks dead job`).not.toMatch(/dead (background )?jobs?/i);
      }
      expect(flat['audit.table.time'], `${loc} audit.table.time`).not.toContain('UTC');
    }
  });
});

describe('ops admin.json terminology and required keys', () => {
  it('enforces terminology consistency and required new ops keys', () => {
    expect(enFlat['raceDayDetail.cancelNote']).toContain('Cancelling');
    expect(enFlat['cancelRaceDay.intro']).toContain('Cancelling');
    expect(enFlat['cancelRaceDay.errors.NOTE_REQUIRED']).toContain('cancelling');
    expect(enFlat['raceDayDetail.cancelNote']).not.toMatch(/canceling/i);
    expect(enFlat['cancelRaceDay.intro']).not.toMatch(/canceling/i);
    expect(jaFlat['stands.bend']).toBe('コーナースタンド');
    expect(viFlat['stands.bend']).toBe('Khán đài khúc cua');

    const requiredKeys = [
      'shared.staleHeading',
      'shared.staleBody',
      'audit.technicalDetailsLabel',
      'audit.emptyValue',
      'audit.policySummary',
      'audit.outboxStatus.queued',
      'audit.outboxStatus.done',
      'audit.fields.holdMinutes',
      'audit.fields.refundPolicy',
      'users.youBadge',
      'users.confirmPromoteAdmin',
      'users.confirmDemoteAdmin',
      'users.confirmDemoteSelf',
      'users.confirmPromoteButton',
      'users.confirmDemoteButton',
      'users.cancelConfirmButton',
      'users.errors.ROLE_CHANGED',
      'raceDayDetail.confirmFinishHeading',
      'raceDayDetail.confirmFinishBody',
      'raceDayDetail.confirmFinishGateWarning',
      'raceDayDetail.confirmFinishButton',
      'raceDayDetail.errors.NO_PRICE_ENTERED',
      'raceDayDetail.errors.FORMAT_USD',
      'raceDayDetail.errors.FORMAT_JPY',
      'orderDetail.paymentGateways.stripe',
      'orderDetail.paymentGateways.simulator',
      'cancelRaceDay.confirmUpdatedButton',
      'cancelRaceDay.errors.PREVIEW_CHANGED',
      'recovery.createdAtLabel',
      'recovery.orderLinkLabel',
    ];
    for (const key of requiredKeys) {
      expect(enFlat[key], `missing en.${key}`).toBeTruthy();
      expect(jaFlat[key], `missing ja.${key}`).toBeTruthy();
      expect(viFlat[key], `missing vi.${key}`).toBeTruthy();
    }
    expect(extractPlaceholders(enFlat['raceDayDetail.errors.OUT_OF_RANGE']!)).toEqual(['max']);
  });
});

describe('ops pure helpers', () => {
  it('sorts cancel preview currency totals deterministically', () => {
    const serialized = serializeExpectedTotals([
      { currency: 'USD', amountMinor: 4550, orderCount: 1, ticketCount: 2 },
      { currency: 'JPY', amountMinor: 8000, orderCount: 2, ticketCount: 3 },
    ]);
    expect(serialized).toBe('JPY:8000,USD:4550');
    expect(serializeExpectedTotals([])).toBe('');
  });

  it('resolves order creation date in viewer timezone near UTC midnight', () => {
    const nearMidnightUtc = new Date('2027-05-30T01:00:00Z');
    expect(dateInZone(nearMidnightUtc, viewerTimeZone('en'))).toBe('2027-05-29');
    expect(dateInZone(nearMidnightUtc, viewerTimeZone('ja'))).toBe('2027-05-30');
    expect(dateInZone(nearMidnightUtc, viewerTimeZone('vi'))).toBe('2027-05-30');
  });
});

const ownedComponents = [
  'src/ui/admin/cancel-race-day-form.tsx',
  'src/ui/admin/order-refund-form.tsx',
  'src/ui/admin/order-detail-sections.tsx',
  'src/ui/admin/order-timeline.tsx',
  'src/ui/admin/orders-list.tsx',
  'src/ui/admin/race-day-status-panel.tsx',
  'src/ui/admin/race-day-gate-panel.tsx',
  'src/ui/admin/race-days-list.tsx',
  'src/ui/admin/recovery-lists.tsx',
  'src/ui/admin/settings-form.tsx',
  'src/ui/admin/stand-prices-form.tsx',
  'src/ui/admin/user-role-row.tsx',
  'src/ui/admin/users-list.tsx',
];

describe('ops UI component hardening checks', () => {
  it('removes sub-token text-[0.9rem] and raw UTC formatters across owned ops components', () => {
    for (const rel of ownedComponents) {
      const src = readRel(rel);
      expect(src, `${rel} still uses text-[0.9rem]`).not.toContain('text-[0.9rem]');
      expect(src, `${rel} still formats raw UTC`).not.toContain(' UTC`');
    }
  });
});
