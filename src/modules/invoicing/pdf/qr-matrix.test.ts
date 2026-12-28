import { describe, expect, it } from 'vitest';
import { encodeQrMatrix, type QrMatrix } from './qr-matrix';

function hasFinderPattern(matrix: QrMatrix, top: number, left: number): boolean {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const border = r === 0 || r === 6 || c === 0 || c === 6;
      const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const expected = border || center;
      if (matrix.get(top + r, left + c) !== expected) {
        return false;
      }
    }
  }
  return true;
}

describe('encodeQrMatrix ISO/IEC 18004 structure', () => {
  it('encodes short and verify-URL payloads with valid dimensions and finders', () => {
    const shortQr = encodeQrMatrix('HELLO');
    expect(shortQr.version).toBe(1);
    expect(shortQr.size).toBe(21);

    const url =
      'https://royal-racing.example/ja/invoices/verify/RRV1.RR-2026-000124.abcdefghijklmnopqrstuv';
    const urlQr = encodeQrMatrix(url);
    expect(urlQr.version).toBeGreaterThanOrEqual(4);
    expect(urlQr.version).toBeLessThanOrEqual(10);
    expect(urlQr.size).toBe(17 + urlQr.version * 4);

    for (const qr of [shortQr, urlQr]) {
      expect(hasFinderPattern(qr, 0, 0)).toBe(true);
      expect(hasFinderPattern(qr, 0, qr.size - 7)).toBe(true);
      expect(hasFinderPattern(qr, qr.size - 7, 0)).toBe(true);
      expect(qr.get(4 * qr.version + 9, 8)).toBe(true);
    }
  });

  it('produces alternating timing patterns and deterministic output', () => {
    const text = 'https://royal-racing.example/invoices/verify/RRV1.RR-2026-000124.ABCDEFGHIJKLMNOPQRSTUV';
    const first = encodeQrMatrix(text);
    const second = encodeQrMatrix(text);

    expect(first.size).toBe(second.size);
    for (let i = 8; i < first.size - 8; i += 1) {
      const expected = i % 2 === 0;
      expect(first.get(6, i)).toBe(expected);
      expect(first.get(i, 6)).toBe(expected);
    }
    for (let r = 0; r < first.size; r += 1) {
      for (let c = 0; c < first.size; c += 1) {
        expect(first.get(r, c)).toBe(second.get(r, c));
      }
    }
  });
});

function readFormatCopy1(qr: QrMatrix): number {
  let bits = 0;
  for (let i = 0; i <= 5; i += 1) bits = (bits << 1) | (qr.get(8, i) ? 1 : 0);
  bits = (bits << 1) | (qr.get(8, 7) ? 1 : 0);
  bits = (bits << 1) | (qr.get(8, 8) ? 1 : 0);
  bits = (bits << 1) | (qr.get(7, 8) ? 1 : 0);
  for (let i = 9; i <= 14; i += 1) bits = (bits << 1) | (qr.get(14 - i, 8) ? 1 : 0);
  return bits;
}

function readFormatCopy2(qr: QrMatrix): number {
  let bits = 0;
  for (let i = 0; i <= 6; i += 1) bits = (bits << 1) | (qr.get(qr.size - 1 - i, 8) ? 1 : 0);
  for (let i = 7; i <= 14; i += 1) bits = (bits << 1) | (qr.get(8, qr.size - 15 + i) ? 1 : 0);
  return bits;
}

describe('encodeQrMatrix format info and dark module integrity', () => {
  it('keeps dark module true and copy1 === copy2 across diverse payloads and versions', () => {
    const samples = [
      'A',
      'HELLO',
      'test-1',
      'https://royal-racing.example/en/invoices/verify/RRV1.RR-2026-000124.ABCDEFGHIJKLMNOPQRSTUV',
      'https://royal-racing.example/ja/invoices/verify/RRV1.RR-2026-000124.abcdefghijklmnopqrstuv',
      'https://royal-racing.example/vi/invoices/verify/RRV1.RR-2026-000124.0123456789-_abcdefghij',
      'https://royal-racing.example/東京優駿',
      'X'.repeat(213),
    ];
    for (const sample of samples) {
      const qr = encodeQrMatrix(sample);
      expect(qr.get(4 * qr.version + 9, 8)).toBe(true);
      expect(readFormatCopy1(qr)).toBe(readFormatCopy2(qr));
    }
  });
});

describe('encodeQrMatrix UTF-8 and bounds', () => {
  it('handles UTF-8 strings and rejects empty or oversized payloads', () => {
    const utf8 = encodeQrMatrix('https://royal-racing.example/東京優駿');
    expect(utf8.version).toBeGreaterThanOrEqual(2);
    expect(() => encodeQrMatrix('')).toThrow(RangeError);
    expect(() => encodeQrMatrix('x'.repeat(300))).toThrow(RangeError);
    expect(() => utf8.get(-1, 0)).toThrow(RangeError);
    expect(() => utf8.get(0, utf8.size)).toThrow(RangeError);
  });
});
