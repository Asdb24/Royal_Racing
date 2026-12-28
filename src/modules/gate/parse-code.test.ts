import { describe, expect, it } from 'vitest';
import { signTicket } from '@/modules/tickets';
import { parseScanCode } from './parse-code';

const SECRET = 'gate-parse-test-secret-0123456789abcdef';
const OTHER_SECRET = 'gate-parse-other-secret-0123456789abcde';
const SAMPLE_CODE = 'T23456789ABC';

function mutateCharAt(input: string, index: number): string {
  const original = input[index]!;
  const replacement = original === 'A' ? 'B' : 'A';
  return `${input.slice(0, index)}${replacement}${input.slice(index + 1)}`;
}

describe('parseScanCode basic inputs', () => {
  it('accepts valid 12-char manual codes and trims/uppercases them', () => {
    expect(parseScanCode(SAMPLE_CODE, SECRET)).toEqual({
      ok: true,
      code: SAMPLE_CODE,
      qrVersion: null,
      fromQr: false,
    });
    expect(parseScanCode(`  ${SAMPLE_CODE.toLowerCase()} \n`, SECRET)).toEqual({
      ok: true,
      code: SAMPLE_CODE,
      qrVersion: null,
      fromQr: false,
    });
  });

  it('rejects empty and whitespace-only inputs as EMPTY_CODE', () => {
    expect(parseScanCode('', SECRET)).toEqual({ ok: false, reason: 'EMPTY_CODE' });
    expect(parseScanCode('   \t\n  ', SECRET)).toEqual({ ok: false, reason: 'EMPTY_CODE' });
  });

  it('rejects 10,000-char strings, emoji strings, and malformed codes as INVALID_FORMAT', () => {
    expect(parseScanCode('A'.repeat(10_000), SECRET)).toEqual({ ok: false, reason: 'INVALID_FORMAT' });
    expect(parseScanCode(`${'X'.repeat(512)}Y`, SECRET)).toEqual({ ok: false, reason: 'INVALID_FORMAT' });
    expect(parseScanCode('🎫🐎🏁', SECRET)).toEqual({ ok: false, reason: 'INVALID_FORMAT' });
    expect(parseScanCode('T01IOABCDEFG', SECRET)).toEqual({ ok: false, reason: 'INVALID_FORMAT' });
    expect(parseScanCode('SHORT', SECRET)).toEqual({ ok: false, reason: 'INVALID_FORMAT' });
  });
});

describe('parseScanCode signed QR verification', () => {
  it('accepts a valid signed QR payload and rejects wrong secret', () => {
    const qr = signTicket({ code: SAMPLE_CODE, qrVersion: 2 }, SECRET);
    expect(parseScanCode(`  ${qr}  `, SECRET)).toEqual({
      ok: true,
      code: SAMPLE_CODE,
      qrVersion: 2,
      fromQr: true,
    });
    expect(parseScanCode(qr, OTHER_SECRET)).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
  });

  it('rejects a single-character mutation at every position of a signed QR string', () => {
    const qr = signTicket({ code: SAMPLE_CODE, qrVersion: 1 }, SECRET);
    expect(qr.length).toBeGreaterThan(30);
    for (let i = 0; i < qr.length; i++) {
      const mutated = mutateCharAt(qr, i);
      expect(mutated).not.toBe(qr);
      expect(parseScanCode(mutated, SECRET), `position ${i}: ${mutated}`).toEqual({
        ok: false,
        reason: 'INVALID_SIGNATURE',
      });
    }
  });

  it('rejects oversized dotted QR payloads safely as INVALID_FORMAT', () => {
    const huge = `RR1.${SAMPLE_CODE}.1.${'A'.repeat(10_000)}`;
    expect(parseScanCode(huge, SECRET)).toEqual({ ok: false, reason: 'INVALID_FORMAT' });
  });
});
