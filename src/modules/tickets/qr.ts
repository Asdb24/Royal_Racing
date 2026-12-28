import { createHmac, timingSafeEqual } from 'node:crypto';

const QR_PREFIX = 'RR1';
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,31}$/;
const VERSION_PATTERN = /^[1-9]\d*$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const SIGNATURE_BYTES = 16;

export type TicketQrPayload = {
  code: string;
  qrVersion: number;
};

function computeSignature(payload: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest()
    .subarray(0, SIGNATURE_BYTES)
    .toString('base64url');
}

function assertValidSecret(secret: string): void {
  if (secret.length === 0) {
    throw new RangeError('QR signing secret must not be empty');
  }
}

export function signTicket(ticket: TicketQrPayload, secret: string): string {
  assertValidSecret(secret);
  if (!CODE_PATTERN.test(ticket.code)) {
    throw new RangeError(`Invalid ticket code: ${ticket.code}`);
  }
  if (!Number.isSafeInteger(ticket.qrVersion) || ticket.qrVersion < 1) {
    throw new RangeError('qrVersion must be a positive safe integer');
  }
  const body = `${QR_PREFIX}.${ticket.code}.${ticket.qrVersion}`;
  return `${body}.${computeSignature(body, secret)}`;
}

export function readTicket(
  text: string,
  secret: string,
): TicketQrPayload | null {
  if (secret.length === 0 || text.length === 0) {
    return null;
  }
  const parts = text.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const [prefix, code, versionText, sig] = parts;
  if (
    prefix !== QR_PREFIX ||
    code === undefined ||
    versionText === undefined ||
    sig === undefined ||
    !CODE_PATTERN.test(code) ||
    !VERSION_PATTERN.test(versionText) ||
    !SIGNATURE_PATTERN.test(sig)
  ) {
    return null;
  }
  const qrVersion = Number(versionText);
  if (!Number.isSafeInteger(qrVersion) || qrVersion < 1) {
    return null;
  }
  const expected = computeSignature(`${prefix}.${code}.${versionText}`, secret);
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (
    actualBuf.length !== expectedBuf.length ||
    !timingSafeEqual(actualBuf, expectedBuf)
  ) {
    return null;
  }
  return { code, qrVersion };
}
