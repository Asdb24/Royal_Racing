import { describe, expect, it } from 'vitest';
import { createRequestLogger, getRequestId, sanitizeUrlForLog } from './logger';

it('emits single-line JSON with time, level, requestId, and event', () => {
  const lines: string[] = [];
  const logger = createRequestLogger('req-abc-1234', (line) => lines.push(line));
  logger.info('demo.reset_started', { orderId: 42, status: 'ok', durationMs: 120 });

  expect(lines).toHaveLength(1);
  const raw = lines[0]!;
  expect(raw.endsWith('\n')).toBe(true);
  expect(raw.slice(0, -1)).not.toContain('\n');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  expect(typeof parsed.time).toBe('string');
  expect(parsed).toMatchObject({ level: 'info', requestId: 'req-abc-1234', event: 'demo.reset_started', orderId: 42, status: 'ok', durationMs: 120 });
});

it('validates incoming x-request-id or generates a fresh UUID', () => {
  expect(getRequestId(new Headers({ 'x-request-id': 'valid_req-123.4' }))).toBe('valid_req-123.4');
  expect(getRequestId(new Headers({ 'x-request-id': 'bad id with spaces!' }))).toMatch(/^[0-9a-f-]{36}$/);
  expect(getRequestId(new Headers({ 'x-request-id': 'short' }))).toMatch(/^[0-9a-f-]{36}$/);
  expect(getRequestId(null)).toMatch(/^[0-9a-f-]{36}$/);
});

describe('log leak prevention', () => {
  it('scrubs canary emails, names, tokens, cookies, signatures, passwords, and sensitive query params', () => {
    const canaries = [
      'alice.secret@example.com',
      'Alice SecretName',
      'tok_live_canary_998877665544',
      'whsec_canary_1122334455667788',
      'session=sess_canary_abcdef123456',
      'superSecretPass123!',
      'sig_canary_deadbeef99',
      'tok_query_canary',
      'bob.query@example.org',
    ];
    const lines: string[] = [];
    const logger = createRequestLogger('req-leak-test-01', (line) => lines.push(line));
    const url = sanitizeUrlForLog(
      'https://royal.example/verify?token=tok_query_canary&email=bob.query@example.org&sig=sig_canary_deadbeef99&page=2',
    );
    expect(url).toContain('/verify');
    expect(url).toContain('page=2');

    logger.error('request.failed', {
      email: 'alice.secret@example.com',
      name: 'Alice SecretName',
      nested: {
        buyerName: 'Alice SecretName',
        authorization: 'Bearer tok_live_canary_998877665544',
        cookie: 'session=sess_canary_abcdef123456',
        signature: 'sig_canary_deadbeef99',
        password: 'superSecretPass123!',
        secret: 'whsec_canary_1122334455667788',
        safeCount: 3,
      },
      url,
      items: ['contact alice.secret@example.com with Bearer tok_live_canary_998877665544'],
      err: new Error('failed for alice.secret@example.com Bearer tok_live_canary_998877665544'),
      page: 2,
    });

    const output = lines[0]!;
    for (const canary of canaries) {
      expect(output, `leaked canary: ${canary}`).not.toContain(canary);
    }
    const parsed = JSON.parse(output) as Record<string, unknown>;
    expect(parsed.page).toBe(2);
    expect((parsed.nested as Record<string, unknown>).safeCount).toBe(3);
  });
});

describe('log spoofing and URL redaction (OP-2)', () => {
  it('prevents log fields from spoofing envelope keys (OP-2)', () => {
    const lines: string[] = [];
    const logger = createRequestLogger('real-req-1234', (line) => lines.push(line));
    logger.info('real.event', {
      time: 'FAKE_TIME',
      level: 'error',
      requestId: 'spoofed-req',
      event: 'spoofed.event',
      note: 'ok',
    });
    const parsed = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(parsed.time).not.toBe('FAKE_TIME');
    expect(parsed.level).toBe('info');
    expect(parsed.requestId).toBe('real-req-1234');
    expect(parsed.event).toBe('real.event');
    expect(parsed.note).toBe('ok');
  });

  it('redacts URL userinfo, query passwords, and nested secrets inside next params (OP-2)', () => {
    const lines: string[] = [];
    const logger = createRequestLogger('req-url-redact-01', (line) => lines.push(line));
    logger.error('db.failed', {
      raw: 'postgres://admin:superpass123@db:5432/royal?password=qpass',
      smtp: 'smtp://mailer:smtppass456@mail.example:587',
      sanitized: sanitizeUrlForLog(
        'https://royal.example/sign-in?next=%2Fverify%3Ftoken%3DSECRET_NEXT&token=TOP_SECRET&page=1',
      ),
      sanitizedDb: sanitizeUrlForLog('postgres://admin:superpass123@db:5432/royal?password=qpass'),
    });
    const output = lines[0]!;
    for (const secret of ['superpass123', 'qpass', 'smtppass456', 'SECRET_NEXT', 'TOP_SECRET']) {
      expect(output, `leaked: ${secret}`).not.toContain(secret);
    }
    expect(output).toContain('page=1');
  });

});

describe('secrets in unusual text (OP-2)', () => {
  it('finds secrets in long, repeatedly encoded and unusual text, and keeps ordinary codes', () => {
    const lines: string[] = [];
    const logger = createRequestLogger('req-url-deep-01', (line) => lines.push(line));
    logger.error('db.failed', {
      long: `postgres://royal:${'L0NG'.repeat(120)}@db:5432/royal`,
      hash: 'postgres://royal:HA#SH/PW@db:5432/royal',
      query: 'https://royal.example/x?pass=PASS_1&api-key=API_2',
      header: 'x-revalidate-secret: HEAD_3',
      bare: 'token=BARE_4',
      twice: sanitizeUrlForLog('/sign-in?next=%252Fverify%253Ftoken%253DTWICE_5'),
      compound: sanitizeUrlForLog('/cb?access_token=ACCESS_6&page=2'),
      note: 'statement failed, code=42P01',
    });
    const output = lines[0]!;
    for (const secret of ['L0NG', 'HA#SH', 'PASS_1', 'API_2', 'HEAD_3', 'BARE_4', 'TWICE_5', 'ACCESS_6']) {
      expect(output, `leaked: ${secret}`).not.toContain(secret);
    }
    expect(output).toContain('code=42P01');
    expect(output).toContain('page=2');
  });

  it('keeps errorName visible while redacting compound query secrets and @ in URL passwords', () => {
    const lines: string[] = [];
    const logger = createRequestLogger('req-url-edge-01', (line) => lines.push(line));
    logger.error('db.failed', {
      errorName: 'DatabaseError',
      atPass: 'postgres://royal:p@ss@db.internal:5432/royal',
      compound: 'https://royal.example/cb?access_token=ACC_1&client_secret=CS_2&stripe_signature=SS_3&code=CD_4&page=2',
    });
    const output = lines[0]!;
    const parsed = JSON.parse(output) as Record<string, unknown>;
    expect(parsed.errorName).toBe('DatabaseError');
    for (const secret of ['p@ss', 'ss@db', 'ACC_1', 'CS_2', 'SS_3', 'CD_4']) {
      expect(output, `leaked: ${secret}`).not.toContain(secret);
    }
    expect(output).toContain('page=2');
  });
});

const logged = (text: string) => {
  const lines: string[] = [];
  createRequestLogger('req-names-0001', (line) => lines.push(line)).info('probe', { text });
  return (JSON.parse(lines[0]!) as { text: string }).text;
};

describe('secrets behind other names and separators (OP-2)', () => {
  it.each([
    ['https://api.example/v1?key=LEAK&access_key=LEAK&db_pass=LEAK&user_auth=LEAK&auth_code=LEAK'],
    ['redirect to /sign-in?next=%2Fverify%3Ftoken%3DLEAK'],
    ['redirect to /sign-in?next=%252Fcb%253Fdb_pass%253DLEAK'],
    ['amqp://user:PA#LEAK@broker:5672/vhost'],
    ['https://user:PA#LEAK@internal:8080/v1'],
    ['Authorization: Token LEAK'],
    ['Cookie: sid=LEAK; other=LEAK'],
    ['secret: LEAK'],
    ['{"password":"LEAK"}'],
    ['(token=LEAK), "secret=LEAK"'],
    ['Bearer part1:LEAK'],
    ['postgres://royal:LEAKLEAK@db:5432/royal'],
    ['https://api.example/v1?authCode=LEAK&dbPass=LEAK&accessKey=LEAK&userSession=LEAK&DB_PASS=LEAK'],
    ['open https://api.example/x?email=LEAK%40example.com'],
    ['next=%2Fverify%3Femail%3DLEAK%2540example.com'],
    ['postgres%3A%2F%2Fadmin%3ALEAK%40db%3A5432%2Fapp'],
    ['{"accessToken":"LEAK","clientSecret":"LEAK","db_pass":"LEAK","session":"LEAK"}'],
    ['{"password":"one LEAK"}'],
    [String.raw`{\"password\":\"one LEAK\"}`],
    ['x-session-id: LEAK'],
  ])('hides the secret in %s', (text) => {
    expect(logged(text)).not.toContain('LEAK');
  });

  it.each([
    [`postgres://royal:${'LEAK'.repeat(3000)}@db:5432/royal`],
    [`postgres://royal:p@ss${'LEAK'.repeat(3000)}@db:5432/royal`],
    [`https://${'LEAK'.repeat(3000)}@api.example/v1`],
  ])('hides a password longer than the part that is scanned', (text) => {
    expect(logged(text)).not.toContain('LEAK');
    expect(sanitizeUrlForLog(text)).not.toContain('LEAK');
  });

  it('hides fields with compound names at any depth, and keeps the ones that help', () => {
    const lines: string[] = [];
    createRequestLogger('req-fields-001', (line) => lines.push(line)).info('probe', {
      db_pass: 'LEAK', dbPass: 'LEAK', passwd: 'LEAK', userPwd: 'LEAK', privateKey: 'LEAK', user_auth: 'LEAK', authCode: 'LEAK',
      nested: { list: [{ access_key: 'LEAK' }] },
      errorCode: '42P01', orderCode: 'RR123', dedupeKey: 'expire_payment:9',
    });
    expect(lines[0]).not.toContain('LEAK');
    for (const kept of ['42P01', 'RR123', 'expire_payment:9']) expect(lines[0]).toContain(kept);
  });

  it.each([
    ['/cb?db_pass=LEAK&user_auth=LEAK&private_key=LEAK&authCode=LEAK'],
    ['/sign-in?next=%2Fcb%3Fdb_pass%3DLEAK'],
    ['/cb?DB_PASS=LEAK&ACCESS_KEY=LEAK&USER_AUTH=LEAK&AUTH_CODE=LEAK'],
    ['/sign-in?next=%2Fcb%3FDB_PASS%3DLEAK'],
    ['postgres://royal:5/LEAK@db:5432/royal'],
  ])('hides the secret in the address %s', (url) => {
    expect(sanitizeUrlForLog(url)).not.toContain('LEAK');
  });
});

describe('what the log filter leaves alone, and how fast it is (OP-2)', () => {
  it('keeps text that only looks similar', () => {
    const text = 'dedupe-key: expire_payment:9 bypass=true compass=north monkey=1 code=42P01';
    expect(logged(text)).toBe(text);
    expect(sanitizeUrlForLog('/horses?postcode=100&page=2')).toBe('/horses?postcode=100&page=2');
    expect(sanitizeUrlForLog('/horses?q=50%25ff')).toBe('/horses?q=50%25ff');
    expect(logged('{"cookie":"none","status":200}')).toContain('"status":200');
  });

  it('stays fast on hostile input', () => {
    const started = performance.now();
    for (const part of ['a', 'a_', 'a-', 'a://', '%25', 'a=', 'a: ', '\\"', 'key="', 'a%40']) {
      const text = part.repeat(100_000 / part.length);
      logged(text);
      sanitizeUrlForLog(`/x?${Array.from({ length: 12 }, (_, i) => `p${i}=${text.slice(0, 8_000)}`).join('&')}`);
      sanitizeUrlForLog(`/x?p=${text.slice(0, 7_000)}`);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
