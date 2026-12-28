import { describe, expect, it } from 'vitest';
import { readTicket, signTicket } from './qr';

const SECRET = 'test-ticket-secret-for-unit-tests-only-123456';
const OTHER_SECRET = 'other-ticket-secret-for-unit-tests-only-987654';
const SAMPLE_TICKET = { code: 'T-DEMO00001', qrVersion: 1 };

function flipCharAt(value: string, index: number): string {
  const ch = value.charAt(index);
  const replacement = ch === 'A' ? 'B' : 'A';
  return value.slice(0, index) + replacement + value.slice(index + 1);
}

describe('signTicket and readTicket core behavior', () => {
  it('signs deterministically in RR1.<code>.<version>.<sig> format', () => {
    const first = signTicket(SAMPLE_TICKET, SECRET);
    const second = signTicket(SAMPLE_TICKET, SECRET);

    expect(first).toBe(second);
    expect(first).toMatch(/^RR1\.T-DEMO00001\.1\.[A-Za-z0-9_-]{22}$/);
    expect(readTicket(first, SECRET)).toEqual(SAMPLE_TICKET);
  });

  it('rejects flipping any single character at every position', () => {
    const qr = signTicket(SAMPLE_TICKET, SECRET);
    for (let i = 0; i < qr.length; i += 1) {
      expect(readTicket(flipCharAt(qr, i), SECRET)).toBeNull();
    }
  });

  it('rejects flipping the last signature character to any other base64url char', () => {
    const qr = signTicket(SAMPLE_TICKET, SECRET);
    const alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const lastChar = qr.charAt(qr.length - 1);
    for (const candidate of alphabet) {
      if (candidate === lastChar) continue;
      const mutated = qr.slice(0, -1) + candidate;
      expect(readTicket(mutated, SECRET)).toBeNull();
    }
  });
});

describe('readTicket validation and security checks', () => {
  it('rejects wrong or empty secret', () => {
    const qr = signTicket(SAMPLE_TICKET, SECRET);
    expect(readTicket(qr, OTHER_SECRET)).toBeNull();
    expect(readTicket(qr, '')).toBeNull();
    expect(() => signTicket(SAMPLE_TICKET, '')).toThrow(RangeError);
  });

  it('rejects malformed envelopes, whitespace, extra segments, and bad versions', () => {
    const qr = signTicket(SAMPLE_TICKET, SECRET);
    expect(readTicket(` ${qr}`, SECRET)).toBeNull();
    expect(readTicket(`${qr} `, SECRET)).toBeNull();
    expect(readTicket(`${qr}.extra`, SECRET)).toBeNull();
    expect(readTicket(qr.replace('RR1.', 'RR2.'), SECRET)).toBeNull();
    expect(readTicket(qr.replace('.1.', '.01.'), SECRET)).toBeNull();
    expect(readTicket(qr.replace('.1.', '.0.'), SECRET)).toBeNull();
    expect(readTicket('', SECRET)).toBeNull();
  });

  it('supports higher positive qrVersion values', () => {
    const ticket = { code: 'T8F3K2Q9M1P', qrVersion: 12 };
    const qr = signTicket(ticket, SECRET);
    expect(readTicket(qr, SECRET)).toEqual(ticket);
  });

  it('rejects invalid code or qrVersion when signing', () => {
    expect(() => signTicket({ code: 'bad', qrVersion: 1 }, SECRET)).toThrow(
      RangeError,
    );
    expect(() =>
      signTicket({ code: 'T-DEMO00001', qrVersion: 0 }, SECRET),
    ).toThrow(RangeError);
    expect(() =>
      signTicket({ code: 'T-DEMO00001', qrVersion: 1.5 }, SECRET),
    ).toThrow(RangeError);
  });
});
