import { describe, expect, it } from 'vitest';
import { formatAuditObject, type AuditFormatContext } from './format-audit';
import { formatOperationalDateTime } from './format-operational-time';

const FIELD_MAP: Record<string, string> = {
  holdMinutes: 'Hold duration',
  refundPartialBps: 'Partial refund rate',
  refundPolicy: 'Refund policy',
  status: 'Status',
  role: 'Role',
  gateOpen: 'Check-in gate',
  refundMinor: 'Refund amount',
  refundedMinor: 'Refunded total',
  currency: 'Currency',
  bend: 'Bend stand',
  main: 'Main stand',
  resuming: 'Resuming',
  note: 'Internal note',
  closedPackageIds: 'Closed bundles',
  raceDayIds: 'Race day IDs',
};

const T_MAP: Record<string, string> = {
  emptyValue: '-',
  boolYes: 'Yes',
  boolNo: 'No',
  gateOpen: 'Open',
  gateClosed: 'Closed',
  policySummary: '100% over {fullHours}h, {percent}% over {partialHours}h',
  'outboxStatus.queued': 'Queued',
  'outboxStatus.done': 'Done',
};

function makeCtx(overrides?: Partial<AuditFormatContext>): AuditFormatContext {
  return {
    locale: 'en',
    t: (key, values) => {
      if (key.startsWith('fields.')) {
        return FIELD_MAP[key.slice('fields.'.length)] ?? key;
      }
      let out = T_MAP[key] ?? key;
      if (values) {
        for (const [k, v] of Object.entries(values)) {
          out = out.replaceAll(`{${k}}`, String(v));
        }
      }
      return out;
    },
    tStatus: (k) => ({ draft: 'Draft', on_sale: 'On sale', closed: 'Closed' })[k] ?? k,
    tRoles: (k) => ({ customer: 'Customer', gate: 'Gate staff', admin: 'Admin' })[k] ?? k,
    tStands: (k) => ({ bend: 'Bend stand', main: 'Main stand' })[k] ?? k,
    tOrderStatus: (k) => ({ paid: 'Paid', refunded: 'Refunded' })[k] ?? k,
    tRefundStatus: (k) => ({ queued: 'Queued', failed: 'Failed', succeeded: 'Succeeded' })[k] ?? k,
    tJobKinds: (k) => ({ send_refund: 'Send refund to gateway' })[k] ?? k,
    ...overrides,
  };
}

describe('formatAuditObject', () => {
  it('returns emptyValue for null or empty objects', () => {
    const ctx = makeCtx();
    expect(formatAuditObject(null, ctx)).toBe('-');
    expect(formatAuditObject({}, ctx)).toBe('-');
  });

  it('preserves localized field labels when values are null or undefined', () => {
    const out = formatAuditObject({ note: null, holdMinutes: undefined }, makeCtx());
    expect(out).toBe('Internal note: -, Hold duration: -');
  });

  it('formats basis points, policy objects, booleans, and contextual statuses without raw JSON', () => {
    const policyOut = formatAuditObject(
      {
        refundPartialBps: 5000,
        refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
        gateOpen: true,
        resuming: false,
      },
      makeCtx(),
    );
    expect(policyOut).toContain('Partial refund rate: 50%');
    expect(policyOut).toContain('Refund policy: 100% over 168h, 50% over 48h');
    expect(policyOut).toContain('Check-in gate: Open');
    expect(policyOut).toContain('Resuming: No');
    expect(policyOut).not.toContain('{');

    expect(formatAuditObject({ status: 'on_sale' }, makeCtx({ entity: 'race_day' }))).toBe(
      'Status: On sale',
    );
    expect(formatAuditObject({ status: 'refunded' }, makeCtx({ entity: 'order' }))).toBe(
      'Status: Refunded',
    );
    expect(formatAuditObject({ status: 'failed' }, makeCtx({ entity: 'refund' }))).toBe(
      'Status: Failed',
    );
    expect(formatAuditObject({ status: 'done' }, makeCtx({ entity: 'outbox' }))).toBe(
      'Status: Done',
    );
    expect(formatAuditObject({ role: 'admin' }, makeCtx({ entity: 'user' }))).toBe('Role: Admin');
  });
});

describe('formatAuditObject id lists', () => {
  it('formats closedPackageIds and raceDayIds across en, ja, and vi without raw brackets', () => {
    const enClosed = formatAuditObject({ closedPackageIds: [1, 2] }, makeCtx({ locale: 'en' }));
    expect(enClosed).toBe('Closed bundles: #1, #2');
    expect(enClosed).not.toContain('[');
    expect(enClosed).not.toContain(']');

    const jaClosed = formatAuditObject({ closedPackageIds: [1, 2] }, makeCtx({ locale: 'ja' }));
    expect(jaClosed).toBe('Closed bundles: #1、#2');
    expect(jaClosed).not.toContain('[');
    expect(jaClosed).not.toContain(']');

    const viClosed = formatAuditObject({ closedPackageIds: [1, 2] }, makeCtx({ locale: 'vi' }));
    expect(viClosed).toBe('Closed bundles: #1, #2');
    expect(viClosed).not.toContain('[');
    expect(viClosed).not.toContain(']');

    for (const locale of ['en', 'ja', 'vi'] as const) {
      const empty = formatAuditObject({ closedPackageIds: [] }, makeCtx({ locale }));
      expect(empty).toBe('Closed bundles: -');
      expect(empty).not.toContain('[');
      expect(empty).not.toContain(']');
    }

    expect(formatAuditObject({ raceDayIds: [5, 8] }, makeCtx({ locale: 'en' }))).toBe(
      'Race day IDs: #5, #8',
    );
    expect(formatAuditObject({ raceDayIds: [5, 8] }, makeCtx({ locale: 'ja' }))).toBe(
      'Race day IDs: #5、#8',
    );
    expect(formatAuditObject({ raceDayIds: [5, 8] }, makeCtx({ locale: 'vi' }))).toBe(
      'Race day IDs: #5, #8',
    );
  });
});

describe('formatAuditObject currencies and timestamps', () => {
  it('formats currency amounts only when currency is known and never guesses USD or JPY', () => {
    expect(
      formatAuditObject({ refundMinor: 4550, currency: 'USD' }, makeCtx({ locale: 'en' })),
    ).toBe('Refund amount: $45.50, Currency: USD');

    expect(
      formatAuditObject({ main: 4000 }, makeCtx({ locale: 'ja', currency: 'JPY' })),
    ).toBe('Main stand: ¥4,000');

    const unknownCurrency = formatAuditObject({ bend: 4500 }, makeCtx({ locale: 'en' }));
    expect(unknownCurrency).toBe('Bend stand: 4,500');
    expect(unknownCurrency).not.toContain('$');
    expect(unknownCurrency).not.toContain('¥');
  });

  it('formats ISO-8601 UTC timestamp strings via formatOperationalDateTime', () => {
    const iso = '2027-05-30T12:30:00.000Z';
    const out = formatAuditObject({ firstRaceAt: iso }, makeCtx({ locale: 'en' }));
    expect(out).not.toContain(iso);
    expect(out).toContain(formatOperationalDateTime(new Date(iso), 'en'));

    const plainIso = '2027-05-30T12:30:00Z';
    const outJa = formatAuditObject({ firstRaceAt: plainIso }, makeCtx({ locale: 'ja' }));
    expect(outJa).not.toContain(plainIso);
    expect(outJa).toContain(formatOperationalDateTime(new Date(plainIso), 'ja'));
  });
});

describe('formatOperationalDateTime', () => {
  it('formats dates in viewer timezone for en, ja, and vi without throwing on invalid dates', () => {
    const sample = new Date('2027-05-30T12:30:00Z');
    const en = formatOperationalDateTime(sample, 'en');
    expect(en).toContain('May 30, 2027');
    expect(en).toContain('08:30');
    expect(en).toContain('EDT');

    const ja = formatOperationalDateTime(sample, 'ja');
    expect(ja).toContain('2027年5月30日');
    expect(ja).toContain('21:30');
    expect(ja).toContain('JST');

    const vi = formatOperationalDateTime(sample, 'vi');
    expect(vi).toContain('30/05/2027');
    expect(vi).toContain('19:30');

    expect(formatOperationalDateTime(new Date('invalid'), 'en')).toBe('-');
  });
});
