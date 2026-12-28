import { createHmac, timingSafeEqual } from 'node:crypto';
import { INVOICE_NUMBER_PATTERN, type Locale } from './snapshot';

const VERIFY_PREFIX = 'RRV1';
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const SIGNATURE_BYTES = 16;

function computeSignature(payload: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest()
    .subarray(0, SIGNATURE_BYTES)
    .toString('base64url');
}

export function signInvoiceVerifyToken(
  invoiceNumber: string,
  secret: string,
): string {
  if (secret.length === 0) {
    throw new RangeError('Invoice verify secret must not be empty');
  }
  if (!INVOICE_NUMBER_PATTERN.test(invoiceNumber)) {
    throw new RangeError(`Invalid invoice number: ${invoiceNumber}`);
  }
  const body = `${VERIFY_PREFIX}.${invoiceNumber}`;
  return `${body}.${computeSignature(body, secret)}`;
}

export function readInvoiceVerifyToken(
  token: string,
  secret: string,
): { invoiceNumber: string } | null {
  if (secret.length === 0 || token.length === 0) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [prefix, invoiceNumber, sig] = parts;
  if (
    prefix !== VERIFY_PREFIX ||
    invoiceNumber === undefined ||
    sig === undefined ||
    !INVOICE_NUMBER_PATTERN.test(invoiceNumber) ||
    !SIGNATURE_PATTERN.test(sig)
  ) {
    return null;
  }
  const expected = computeSignature(`${prefix}.${invoiceNumber}`, secret);
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (
    actualBuf.length !== expectedBuf.length ||
    !timingSafeEqual(actualBuf, expectedBuf)
  ) {
    return null;
  }
  return { invoiceNumber };
}

export function buildInvoiceVerifyUrl(
  baseUrl: string,
  invoiceNumber: string,
  secret: string,
  locale: Locale,
): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new RangeError(`Invalid verify baseUrl: ${baseUrl}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new RangeError(`Verify baseUrl must use http or https: ${baseUrl}`);
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new RangeError(`Verify baseUrl must not include query or fragment: ${baseUrl}`);
  }
  const token = signInvoiceVerifyToken(invoiceNumber, secret);
  const trimmedBase = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  const prefix = locale === 'en' ? '' : `/${locale}`;
  return `${trimmedBase}${prefix}/invoices/verify/${token}`;
}
