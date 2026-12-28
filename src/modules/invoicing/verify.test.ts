import { describe, expect, it } from 'vitest';
import { readTicket, signTicket } from '../tickets';
import {
  buildInvoiceVerifyUrl,
  readInvoiceVerifyToken,
  signInvoiceVerifyToken,
} from './verify';

const SECRET = 'test-invoice-verify-secret-for-unit-tests-only';
const OTHER_SECRET = 'other-invoice-verify-secret-for-unit-tests-xyz';
const INVOICE_NUMBER = 'RR-2026-000124';

function flipCharAt(value: string, index: number): string {
  const ch = value.charAt(index);
  const replacement = ch === 'A' ? 'B' : 'A';
  return value.slice(0, index) + replacement + value.slice(index + 1);
}

describe('signInvoiceVerifyToken and readInvoiceVerifyToken', () => {
  it('signs deterministically and verifies cleanly', () => {
    const first = signInvoiceVerifyToken(INVOICE_NUMBER, SECRET);
    const second = signInvoiceVerifyToken(INVOICE_NUMBER, SECRET);
    expect(first).toBe(second);
    expect(first).toMatch(/^RRV1\.RR-2026-000124\.[A-Za-z0-9_-]{22}$/);
    expect(readInvoiceVerifyToken(first, SECRET)).toEqual({
      invoiceNumber: INVOICE_NUMBER,
    });
  });

  it('rejects flipping any single character at every position', () => {
    const token = signInvoiceVerifyToken(INVOICE_NUMBER, SECRET);
    for (let i = 0; i < token.length; i += 1) {
      expect(readInvoiceVerifyToken(flipCharAt(token, i), SECRET)).toBeNull();
    }
  });

  it('separates domain from ticket QR tokens even with the same secret', () => {
    const ticketQr = signTicket({ code: 'T-DEMO00001', qrVersion: 1 }, SECRET);
    const invoiceToken = signInvoiceVerifyToken(INVOICE_NUMBER, SECRET);
    expect(readInvoiceVerifyToken(ticketQr, SECRET)).toBeNull();
    expect(readTicket(invoiceToken, SECRET)).toBeNull();
  });

  it('rejects wrong secret, empty secret, whitespace, and malformed invoice numbers', () => {
    const token = signInvoiceVerifyToken(INVOICE_NUMBER, SECRET);
    expect(readInvoiceVerifyToken(token, OTHER_SECRET)).toBeNull();
    expect(readInvoiceVerifyToken(token, '')).toBeNull();
    expect(readInvoiceVerifyToken(` ${token}`, SECRET)).toBeNull();
    expect(readInvoiceVerifyToken(`${token}.x`, SECRET)).toBeNull();
    expect(() => signInvoiceVerifyToken('RR-2026-1', SECRET)).toThrow(RangeError);
    expect(() => signInvoiceVerifyToken(INVOICE_NUMBER, '')).toThrow(RangeError);
  });
});

describe('buildInvoiceVerifyUrl', () => {
  it('builds localized verification URLs with no prefix for en', () => {
    const token = signInvoiceVerifyToken(INVOICE_NUMBER, SECRET);
    expect(
      buildInvoiceVerifyUrl('https://royal-racing.example/', INVOICE_NUMBER, SECRET, 'en'),
    ).toBe(`https://royal-racing.example/invoices/verify/${token}`);
    expect(
      buildInvoiceVerifyUrl('https://royal-racing.example', INVOICE_NUMBER, SECRET, 'ja'),
    ).toBe(`https://royal-racing.example/ja/invoices/verify/${token}`);
    expect(
      buildInvoiceVerifyUrl('https://royal-racing.example', INVOICE_NUMBER, SECRET, 'vi'),
    ).toBe(`https://royal-racing.example/vi/invoices/verify/${token}`);
    expect(() =>
      buildInvoiceVerifyUrl('', INVOICE_NUMBER, SECRET, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      buildInvoiceVerifyUrl('ftp://royal-racing.example', INVOICE_NUMBER, SECRET, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      buildInvoiceVerifyUrl('https://royal-racing.example/?ref=1', INVOICE_NUMBER, SECRET, 'en'),
    ).toThrow(RangeError);
    expect(() =>
      buildInvoiceVerifyUrl('https://royal-racing.example#top', INVOICE_NUMBER, SECRET, 'en'),
    ).toThrow(RangeError);
  });
});
