import { describe, expect, it } from 'vitest';
import { logEvent, sanitizeUrlForLog } from '@/lib/logger';

function captureLog(event: string, fields: Record<string, unknown>, requestId = 'req-12345678'): string {
  let out = '';
  logEvent('info', event, fields, {
    requestId,
    writer: (line) => {
      out += line;
    },
  });
  return out;
}

const FAKE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyIsImVtYWlsIjoiYWxpY2VAZXhhbXBsZS5jb20ifQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

describe('log redaction fuzzing', () => {
  it('redacts emails, service URLs, Error stacks/causes, and Bearer tokens', () => {
    const err = new Error('failed for alice@example.com');
    err.stack = 'Error: stack\n  at foo (sk_test_1234567890abcdef)';
    (err as Error & { cause?: unknown }).cause = { token: 'super-secret-cause-value' };

    const line = captureLog('test.event', {
      msg: 'user alice@example.com auth Bearer eyABC123.def456',
      db: 'postgres://admin:s3cr3t@db.internal:5432/royal',
      cookie: 'better-auth.session_token=secret-session-val',
      userEmail: 'taro@example.jp',
      buyerName: '田中太郎',
      vnName: 'Nguyễn Văn A',
      error: err,
    });
    expect(line).not.toContain('alice@example.com');
    expect(line).not.toContain('taro@example.jp');
    expect(line).not.toContain('s3cr3t');
    expect(line).not.toContain('secret-session-val');
    expect(line).not.toContain('sk_test_1234567890abcdef');
    expect(line).not.toContain('super-secret-cause-value');
    expect(line).not.toContain('田中太郎');
    expect(line).not.toContain('Nguyễn Văn A');
  });

  it('checks whether raw JWTs in plain message strings are redacted', () => {
    const line = captureLog('auth.error', { detail: `invalid credential ${FAKE_JWT}` });
    expect(line).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(line).not.toContain('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  });

  it('checks whether invoice verify tokens (RRV1.*) in strings are redacted', () => {
    const token = 'RRV1.INV-2026-000001.AbCdEfGhIjKlMnOpQrStUv';
    const line = captureLog('invoice.check', { detail: `bad token format ${token}` });
    expect(line).not.toContain('AbCdEfGhIjKlMnOpQrStUv');
  });
});

describe('log redaction URL, key, and CRLF fuzzing', () => {
  it('checks whether secrets inside URL path segments are redacted by sanitizeUrlForLog', () => {
    const transferUrl = sanitizeUrlForLog('https://royal-racing.example/tickets/transfer/SECRET_TRANSFER_TOKEN_987654');
    const encodedSlash = sanitizeUrlForLog('https://royal-racing.example/ja/tickets/transfer/tok1%2FsecretTrailingPart');
    const encodedQuery = sanitizeUrlForLog('https://royal-racing.example/tickets/transfer/tok1%3FsecretQuery');
    const encodedFrag = sanitizeUrlForLog('https://royal-racing.example/tickets/transfer/tok1%23secretFrag');
    const encodedSpace = sanitizeUrlForLog('https://royal-racing.example/ja/tickets/transfer/tok1%20secretSpace');
    const encodedNewline = sanitizeUrlForLog('https://royal-racing.example/tickets/transfer/a%0AsecretLine');
    const nestedHash = sanitizeUrlForLog('/sign-in?next=%2Ftickets%2Ftransfer%2Ftok1%23secretNestedHash');
    const nestedSpace = sanitizeUrlForLog('/sign-in?next=%2Ftickets%2Ftransfer%2Ftok1%20secretNestedSpace');
    const nestedNewline = sanitizeUrlForLog('/sign-in?next=%2Ftickets%2Ftransfer%2Ftok1%0AsecretNestedLine');
    const doubleEncodedSlash = sanitizeUrlForLog('https://royal-racing.example/tickets/transfer%252Ftok2%252FsecretTail');
    const invoiceUrl = sanitizeUrlForLog('https://royal-racing.example/invoices/verify/RRV1.INV-2026-000001.AbCdEfGhIjKlMnOpQrStUv');
    expect(transferUrl).not.toContain('SECRET_TRANSFER_TOKEN_987654');
    expect(encodedSlash).not.toContain('secretTrailingPart');
    expect(encodedQuery).not.toContain('secretQuery');
    expect(encodedFrag).not.toContain('secretFrag');
    expect(encodedSpace).not.toContain('secretSpace');
    expect(encodedNewline).not.toContain('secretLine');
    expect(encodedNewline).not.toContain('\n');
    expect(nestedHash).not.toContain('secretNestedHash');
    expect(nestedSpace).not.toContain('secretNestedSpace');
    expect(nestedNewline).not.toContain('secretNestedLine');
    expect(doubleEncodedSlash).not.toContain('secretTail');
    expect(invoiceUrl).not.toContain('AbCdEfGhIjKlMnOpQrStUv');
  });
});

describe('log redaction Bearer and encoded path tokens', () => {
  it('checks whether Bearer token with URL-encoded space (%20) is redacted', () => {
    const line = captureLog('http.header', {
      raw: 'Bearer%20myVerySecretToken12345',
      shortEnc: 'Bearer%20tok',
      plus: 'Bearer+otherSecret12345',
      shortPlus: 'Bearer+tok',
      basic: 'Basic dXNlcjpwYXNz',
      alphaBearer: 'Bearer myVerySecretToken',
    });
    expect(line).not.toContain('myVerySecretToken12345');
    expect(line).not.toContain('Bearer%20tok');
    expect(line).not.toContain('otherSecret12345');
    expect(line).not.toContain('Bearer+tok');
    expect(line).not.toContain('dXNlcjpwYXNz');
    expect(line).not.toContain('myVerySecretToken');
    const encPath = captureLog('path.enc', {
      raw: '/ja/tickets/transfer%252FsuperSecretTok',
      mixedQ: '/tickets/transfer/tok1%2Ffoo%3FsecretMixedQ',
      mixedH: '/tickets/transfer/tok1%2Ffoo%23secretMixedH',
      encSegQ: '/tickets%2Ftransfer/tok1%2Ffoo%3FsecretSegQ',
      encSegH: '/tickets%2Ftransfer/tok1%2Ffoo%23secretSegH',
      encSeg2: '/tickets%252Ftransfer%252Ftok1%253FsecretSeg2',
      invSeg: '/invoices%2Fverify/x%3FsecretInvSeg',
      authSeg: '/auth%2Freset-password/x%23secretAuthSeg',
    });
    expect(encPath).not.toContain('superSecretTok');
    expect(encPath).not.toContain('secretMixedQ');
    expect(encPath).not.toContain('secretMixedH');
    expect(encPath).not.toContain('secretSegQ');
    expect(encPath).not.toContain('secretSegH');
    expect(encPath).not.toContain('secretSeg2');
    expect(encPath).not.toContain('secretInvSeg');
    expect(encPath).not.toContain('secretAuthSeg');
    const longRra = `RRA1.42.${'u'.repeat(90)}.AbCdEfGhIjKlMnOpQrStUv`;
    const rraLine = captureLog('alert.tok', { raw: longRra });
    expect(rraLine).not.toContain('AbCdEfGhIjKlMnOpQrStUv');
    const algNone = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.';
    const jwtLine = captureLog('jwt.none', { raw: `bad ${algNone}` });
    expect(jwtLine).not.toContain('eyJhbGciOiJub25lIn0');
  });
});

describe('log redaction keys, CRLF, and nested URLs', () => {
  it('checks whether PII/emails inside object keys are scrubbed', () => {
    const line = captureLog('map.dump', { 'alice@example.com': 'ok', 'token=superSecretKey99': 1 });
    expect(line).not.toContain('alice@example.com');
    expect(line).not.toContain('superSecretKey99');
  });

  it('checks CRLF and Unicode line separator neutralization in log events', () => {
    const line = captureLog('evil\r\nFAKE_LOG', {
      msg: 'hello\r\nworld\u2028next\u2029end',
      'bad\r\nkey': 'value',
    });
    expect(line.trimEnd().includes('\n')).toBe(false);
    expect(line.trimEnd().includes('\r')).toBe(false);
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(String(parsed.event)).not.toContain('\n');
    expect(String(parsed.msg)).not.toContain('\n');
    expect(String(parsed.msg)).not.toContain('\u2028');
    expect(String(parsed.msg)).not.toContain('\u2029');
  });

  it('checks URLs containing @ inside password and nested redirect query params', () => {
    const nested = sanitizeUrlForLog(
      'https://royal-racing.example/sign-in?next=%2Fverify%3Ftoken%3DSECRET_TOK_XYZ%26email%3Duser%2540example.com',
    );
    expect(nested).not.toContain('SECRET_TOK_XYZ');
    expect(nested).not.toContain('user@example.com');

    const atInPass = captureLog('db.err', { uri: 'https://user:p@ssword@host.example/path' });
    expect(atInPass).not.toContain('ssword');
  });
});

describe('log redaction false-positive and performance checks', () => {
  it('does not redact normal prose, order codes, ticket codes, invoice numbers, or normal paths', () => {
    const line = captureLog('order.viewed', {
      summary: 'Basic Summary and Basic info about Bearer token and Basic authentication for RR23456789 with ticket T23456789ABC and invoice RR-2027-000001',
      orderCode: 'RR23456789',
      ticketCode: 'T23456789ABC',
      invoiceNumber: 'RR-2027-000001',
      path: '/venues/tokyo',
      orderPath: '/orders/RR23456789',
      ticketPath: '/tickets/T23456789ABC/transfer',
    });
    expect(line).not.toContain('[redacted]');
    expect(line).toContain('RR23456789');
    expect(line).toContain('T23456789ABC');
    expect(line).toContain('RR-2027-000001');
    expect(line).toContain('/venues/tokyo');
    expect(line).toContain('/orders/RR23456789');
    expect(line).toContain('/tickets/T23456789ABC/transfer');
    expect(sanitizeUrlForLog('https://royal-racing.example/venues/tokyo?page=2')).toBe(
      'https://royal-racing.example/venues/tokyo?page=2',
    );
  });

  it('handles 1 MB hostile strings without catastrophic backtracking', () => {
    const huge = [
      'Bearer%20' + 'a'.repeat(1_000_000),
      'eyJ' + 'a'.repeat(500_000) + '.' + 'b'.repeat(500_000),
      'RRV1.' + 'A'.repeat(1_000_000),
      '/tickets/transfer/' + 'x'.repeat(1_000_000),
    ];
    const started = performance.now();
    for (const sample of huge) {
      captureLog('perf.check', { sample });
      sanitizeUrlForLog(`https://royal-racing.example${sample.startsWith('/') ? sample : `/path?x=${sample}`}`);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
