import { readTicket } from '@/modules/tickets';

const MANUAL_CODE_RE = /^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$/;
const MAX_SCAN_LENGTH = 512;

export type ParsedScanCode =
  | { ok: true; code: string; qrVersion: number | null; fromQr: boolean }
  | { ok: false; reason: 'EMPTY_CODE' | 'INVALID_FORMAT' | 'INVALID_SIGNATURE' };

export function parseScanCode(raw: string, secret: string): ParsedScanCode {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'EMPTY_CODE' };
  }
  if (trimmed.length > MAX_SCAN_LENGTH) {
    return { ok: false, reason: 'INVALID_FORMAT' };
  }
  if (trimmed.includes('.') || trimmed.startsWith('RR1.')) {
    const payload = readTicket(trimmed, secret);
    if (!payload) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }
    return { ok: true, code: payload.code, qrVersion: payload.qrVersion, fromQr: true };
  }
  const upper = trimmed.toUpperCase();
  if (MANUAL_CODE_RE.test(upper)) {
    return { ok: true, code: upper, qrVersion: null, fromQr: false };
  }
  return { ok: false, reason: 'INVALID_FORMAT' };
}
