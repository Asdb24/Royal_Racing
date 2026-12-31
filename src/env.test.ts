import { expect, it } from 'vitest';
import { parseDatabaseEnv, parseEnv, readRevalidateSecret } from './env';

const VALID_DB = 'postgres://royal:royal@localhost:5433/royal';
const VALID_SITE = 'https://royal.example';
const SECRETS = {
  AUTH_SECRET: 'a'.repeat(32),
  TICKET_SECRET: 'b'.repeat(32),
  PAYMENT_SIMULATOR_SECRET: 'c'.repeat(32),
  JOBS_SECRET: 'd'.repeat(32),
};
const MAIL_AND_AUTH = {
  ...SECRETS,
  SMTP_URL: 'smtp://127.0.0.1:1025',
  MAIL_FROM: 'Royal Racing <noreply@royal-racing.example>',
};
const VALID_ENV = { DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE, ...MAIL_AND_AUTH };

it('names DATABASE_URL when missing', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
});

it('lets database commands run without the web settings', () => {
  expect(parseDatabaseEnv({ DATABASE_URL: VALID_DB })).toEqual({ DATABASE_URL: VALID_DB });
  expect(() => parseDatabaseEnv({ SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
});

it('rejects malformed or non-postgres DATABASE_URL', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: 'abc', SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: 'http://localhost:5433/royal', SITE_URL: VALID_SITE }),
  ).toThrow(/DATABASE_URL/);
});

it('validates SITE_URL strictly', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB })).toThrow(/SITE_URL/);
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: '   ' })).toThrow(/SITE_URL/);
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'not-a-url' })).toThrow(/SITE_URL/);
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'ftp://royal.example' })).toThrow(
    /SITE_URL/,
  );
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'javascript:alert(1)' })).toThrow(
    /SITE_URL/,
  );
});

it('rejects SITE_URL with subpath, embedded credentials, query string, or hash fragment', () => {
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'http://localhost:3150/subpath' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'https://royal.example/a/b/' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'https://user:pass@royal.example' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'https://royal.example?x=1' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'https://royal.example#top' }),
  ).toThrow(/SITE_URL/);
});

it('trims whitespace and strips trailing slashes on SITE_URL', () => {
  expect(
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: `  ${VALID_DB}  `, SITE_URL: `  ${VALID_SITE}///  ` }),
  ).toEqual({
    ...MAIL_AND_AUTH,
    DEMO_MODE: false,
    STRIPE_SECRET_KEY: undefined,
    STRIPE_WEBHOOK_SECRET: undefined,
    TRUSTED_PROXIES: [],
    DATABASE_URL: VALID_DB,
    SITE_URL: VALID_SITE,
  });
});

it('accepts http localhost SITE_URL for local runs', () => {
  expect(parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'http://localhost:3000/' }).SITE_URL).toBe(
    'http://localhost:3000',
  );
});

it('names every missing secret and mail setting', () => {
  const parseBare = () => parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE });
  expect(parseBare).toThrow(/AUTH_SECRET/);
  expect(parseBare).toThrow(/TICKET_SECRET/);
  expect(parseBare).toThrow(/PAYMENT_SIMULATOR_SECRET/);
  expect(parseBare).toThrow(/JOBS_SECRET/);
  expect(parseBare).toThrow(/SMTP_URL/);
  expect(parseBare).toThrow(/MAIL_FROM/);
});

it('rejects short, whitespace-only, and placeholder values for all required secrets', () => {
  for (const key of Object.keys(SECRETS)) {
    const re = new RegExp(key);
    expect(() => parseEnv({ ...VALID_ENV, [key]: 'short' })).toThrow(re);
    expect(() => parseEnv({ ...VALID_ENV, [key]: ' '.repeat(32) })).toThrow(re);
    expect(() => parseEnv({ ...VALID_ENV, [key]: 'dev-only-change-me-at-least-32-chars!!' })).toThrow(re);
    expect(() => parseEnv({ ...VALID_ENV, [key]: 'replace-with-random-secret-at-least-32-chars' })).toThrow(re);
    expect(() => parseEnv({ ...VALID_ENV, [key]: 'DEV-ONLY-CHANGE-ME-0123456789abcdef' })).toThrow(re);
  }
});

it('rejects duplicate values across the four required secrets without leaking them', () => {
  const shared = 'x'.repeat(32) + 'unique-marker-secret';
  const cases: Array<[string, string]> = [
    ['AUTH_SECRET', 'TICKET_SECRET'],
    ['AUTH_SECRET', 'PAYMENT_SIMULATOR_SECRET'],
    ['AUTH_SECRET', 'JOBS_SECRET'],
    ['TICKET_SECRET', 'PAYMENT_SIMULATOR_SECRET'],
    ['TICKET_SECRET', 'JOBS_SECRET'],
    ['PAYMENT_SIMULATOR_SECRET', 'JOBS_SECRET'],
  ];
  for (const [k1, k2] of cases) {
    let msg = '';
    try {
      parseEnv({ ...VALID_ENV, [k1]: shared, [k2]: shared });
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
    }
    expect(msg).toMatch(/distinct/i);
    expect(msg).toContain(k2);
    expect(msg).not.toContain(shared);
  }
});

it('validates optional Stripe test key pair strictly', () => {
  expect(parseEnv({ ...VALID_ENV, STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '   ' })).toMatchObject({
    STRIPE_SECRET_KEY: undefined,
    STRIPE_WEBHOOK_SECRET: undefined,
  });
  expect(
    parseEnv({
      ...VALID_ENV,
      STRIPE_SECRET_KEY: 'sk_test_example_not_real',
      STRIPE_WEBHOOK_SECRET: 'whsec_example_not_real',
    }),
  ).toMatchObject({
    STRIPE_SECRET_KEY: 'sk_test_example_not_real',
    STRIPE_WEBHOOK_SECRET: 'whsec_example_not_real',
  });
  expect(
    parseEnv({
      ...VALID_ENV,
      STRIPE_SECRET_KEY: 'rk_test_example_not_real',
      STRIPE_WEBHOOK_SECRET: 'whsec_example_not_real',
    }).STRIPE_SECRET_KEY,
  ).toBe('rk_test_example_not_real');
  expect(() =>
    parseEnv({ ...VALID_ENV, STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' }),
  ).toThrow(/test/);
  expect(() =>
    parseEnv({ ...VALID_ENV, STRIPE_SECRET_KEY: 'rk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' }),
  ).toThrow(/test/);
  expect(() => parseEnv({ ...VALID_ENV, STRIPE_SECRET_KEY: 'sk_test_x' })).toThrow(/STRIPE_WEBHOOK_SECRET/);
  expect(() => parseEnv({ ...VALID_ENV, STRIPE_WEBHOOK_SECRET: 'whsec_x' })).toThrow(/STRIPE_SECRET_KEY/);
  expect(() =>
    parseEnv({ ...VALID_ENV, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'bad_prefix' }),
  ).toThrow(/STRIPE_WEBHOOK_SECRET/);
});

it('rejects non-SMTP mail server, sender without an address, and MAIL_FROM newlines', () => {
  expect(() => parseEnv({ ...VALID_ENV, SMTP_URL: 'http://127.0.0.1:1025' })).toThrow(/SMTP_URL/);
  expect(() => parseEnv({ ...VALID_ENV, MAIL_FROM: 'not-an-email' })).toThrow(/MAIL_FROM/);
  for (const badFrom of [
    'Royal Racing <a@example.com>\r\nBcc: evil@example.com',
    'Royal Racing <a@example.com>\n',
    'Royal Racing <a@example.com>\r',
    'Royal\u2028Racing <a@example.com>',
    'Royal Racing <a@example.com>\0',
    'Royal\x0bRacing <a@example.com>',
    'Royal\x85Racing <a@example.com>',
  ]) {
    expect(() => parseEnv({ ...VALID_ENV, MAIL_FROM: badFrom })).toThrow(/MAIL_FROM/);
  }
});

it('splits, normalizes IPv4-mapped CIDRs, and validates optional TRUSTED_PROXIES entries', () => {
  expect(parseEnv(VALID_ENV).TRUSTED_PROXIES).toEqual([]);
  expect(parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: ' 127.0.0.1, 10.0.0.1 , ' }).TRUSTED_PROXIES).toEqual([
    '127.0.0.1',
    '10.0.0.1',
  ]);
  expect(parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: '::ffff:10.0.0.0/104, ::ffff:192.0.2.1' }).TRUSTED_PROXIES).toEqual([
    '10.0.0.0/8',
    '192.0.2.1',
  ]);
  for (const bad of ['not-an-ip', '10.0.0.999', '10.0.0.0/33', '2001:db8::/129', '::ffff:10.0.0.0/24']) {
    expect(() => parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: `127.0.0.1, ${bad}` })).toThrow(/TRUSTED_PROXIES/);
  }
  expect(() => parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: '::ffff:10.0.0.0/80' })).toThrow(/96/);
});

it('trims REVALIDATE_SECRET, rejects short/placeholder/duplicate values, and treats blank as undefined', () => {
  const validReval = 'r'.repeat(32);
  expect(
    parseEnv({ ...VALID_ENV, REVALIDATE_SECRET: `  ${validReval}  ` }).REVALIDATE_SECRET,
  ).toBe(validReval);
  expect(
    parseEnv({ ...VALID_ENV, REVALIDATE_SECRET: '   ' }).REVALIDATE_SECRET,
  ).toBeUndefined();
  expect(() => parseEnv({ ...VALID_ENV, REVALIDATE_SECRET: 'x'.repeat(31) })).toThrow(/REVALIDATE_SECRET/);
  expect(() =>
    parseEnv({ ...VALID_ENV, REVALIDATE_SECRET: 'change-me-0123456789abcdefghijkl' }),
  ).toThrow(/REVALIDATE_SECRET/);
  expect(() =>
    parseEnv({ ...VALID_ENV, REVALIDATE_SECRET: SECRETS.AUTH_SECRET }),
  ).toThrow(/REVALIDATE_SECRET.*distinct/i);
  expect(readRevalidateSecret({ REVALIDATE_SECRET: `  ${validReval}  ` })).toBe(validReval);
  expect(readRevalidateSecret({ REVALIDATE_SECRET: 'x'.repeat(31) })).toBeUndefined();
  expect(readRevalidateSecret({ REVALIDATE_SECRET: validReval, AUTH_SECRET: validReval })).toBeUndefined();
  expect(readRevalidateSecret({ REVALIDATE_SECRET: '   ' })).toBeUndefined();
  expect(readRevalidateSecret({})).toBeUndefined();
});

it('parses DEMO_MODE strictly and defaults to false', async () => {
  const { isDemoMode } = await import('./env');
  expect(parseEnv(VALID_ENV).DEMO_MODE).toBe(false);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: '' }).DEMO_MODE).toBe(false);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: '   ' }).DEMO_MODE).toBe(false);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: 'false' }).DEMO_MODE).toBe(false);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: 'FALSE' }).DEMO_MODE).toBe(false);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: '0' }).DEMO_MODE).toBe(false);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: 'true' }).DEMO_MODE).toBe(true);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: 'TRUE' }).DEMO_MODE).toBe(true);
  expect(parseEnv({ ...VALID_ENV, DEMO_MODE: '1' }).DEMO_MODE).toBe(true);
  for (const bad of ['yes', 'no', 'maybe', '2']) {
    expect(() => parseEnv({ ...VALID_ENV, DEMO_MODE: bad })).toThrow(/DEMO_MODE/);
  }
  expect(isDemoMode()).toBe(false);
  expect(isDemoMode({})).toBe(false);
  expect(isDemoMode({ DEMO_MODE: 'false' })).toBe(false);
  expect(isDemoMode({ DEMO_MODE: '0' })).toBe(false);
  expect(isDemoMode({ DEMO_MODE: 'true' })).toBe(true);
  expect(isDemoMode({ DEMO_MODE: '1' })).toBe(true);
  expect(isDemoMode({ DEMO_MODE: 'yes' })).toBe(false);
});

it('validates optional BALLOT_SEED_KEY and resolves master secrets in priority order', async () => {
  const { resolveBallotMasterSecrets } = await import('./env');
  const ballotKey = 'z'.repeat(32);
  expect(parseEnv({ ...VALID_ENV, BALLOT_SEED_KEY: '   ' }).BALLOT_SEED_KEY).toBeUndefined();
  expect(
    parseEnv({ ...VALID_ENV, BALLOT_SEED_KEY: `  ${ballotKey}  ` }).BALLOT_SEED_KEY,
  ).toBe(ballotKey);
  expect(() => parseEnv({ ...VALID_ENV, BALLOT_SEED_KEY: 'x'.repeat(31) })).toThrow(/BALLOT_SEED_KEY/);
  expect(() => parseEnv({ ...VALID_ENV, BALLOT_SEED_KEY: SECRETS.AUTH_SECRET })).toThrow(
    /BALLOT_SEED_KEY.*distinct/i,
  );
  expect(() => parseEnv({ ...VALID_ENV, BALLOT_SEED_KEY: SECRETS.TICKET_SECRET })).toThrow(
    /BALLOT_SEED_KEY.*distinct/i,
  );
  expect(readRevalidateSecret({ REVALIDATE_SECRET: ballotKey, BALLOT_SEED_KEY: ballotKey })).toBeUndefined();
  expect(resolveBallotMasterSecrets({ BALLOT_SEED_KEY: ballotKey, AUTH_SECRET: SECRETS.AUTH_SECRET })).toEqual([
    ballotKey,
    SECRETS.AUTH_SECRET,
  ]);
  expect(resolveBallotMasterSecrets({ BALLOT_SEED_KEY: undefined, AUTH_SECRET: SECRETS.AUTH_SECRET })).toEqual([
    SECRETS.AUTH_SECRET,
  ]);
});

it('trims surrounding whitespace on required secrets including JOBS_SECRET (OP-9a)', () => {
  const padded = `  ${SECRETS.JOBS_SECRET}  `;
  expect(parseEnv({ ...VALID_ENV, JOBS_SECRET: padded }).JOBS_SECRET).toBe(SECRETS.JOBS_SECRET);
});
