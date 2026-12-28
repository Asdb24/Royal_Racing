import { expect, it } from 'vitest';
import { parseDatabaseEnv, parseEnv } from './env';

const VALID_DB = 'postgres://royal:royal@localhost:5433/royal';
const VALID_SITE = 'https://royal.example';
const MAIL_AND_AUTH = {
  AUTH_SECRET: 'a'.repeat(32),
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

it('rejects malformed DATABASE_URL', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: 'abc', SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
});

it('rejects non-postgres DATABASE_URL protocol', () => {
  expect(() =>
    parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: 'http://localhost:5433/royal', SITE_URL: VALID_SITE }),
  ).toThrow(/DATABASE_URL/);
});

it('names SITE_URL when missing', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB })).toThrow(/SITE_URL/);
});

it('rejects empty or malformed SITE_URL', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: '   ' })).toThrow(/SITE_URL/);
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'not-a-url' })).toThrow(/SITE_URL/);
});

it('rejects non-http SITE_URL protocols', () => {
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'ftp://royal.example' })).toThrow(
    /SITE_URL/,
  );
  expect(() => parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'javascript:alert(1)' })).toThrow(
    /SITE_URL/,
  );
});

it('rejects SITE_URL with embedded credentials, query string, or hash fragment', () => {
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
    TRUSTED_PROXIES: [],
    DATABASE_URL: VALID_DB,
    SITE_URL: VALID_SITE,
  });
});

it('accepts http localhost SITE_URL for local runs', () => {
  expect(parseEnv({ ...MAIL_AND_AUTH, DATABASE_URL: VALID_DB, SITE_URL: 'http://localhost:3000/' })).toEqual({
    ...MAIL_AND_AUTH,
    TRUSTED_PROXIES: [],
    DATABASE_URL: VALID_DB,
    SITE_URL: 'http://localhost:3000',
  });
});

it('names every missing sign-in and mail setting', () => {
  const parseBare = () => parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE });
  expect(parseBare).toThrow(/AUTH_SECRET/);
  expect(parseBare).toThrow(/SMTP_URL/);
  expect(parseBare).toThrow(/MAIL_FROM/);
});

it('rejects a short secret, a non-SMTP mail server and a sender without an address', () => {
  expect(() => parseEnv({ ...VALID_ENV, AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
  expect(() => parseEnv({ ...VALID_ENV, SMTP_URL: 'http://127.0.0.1:1025' })).toThrow(/SMTP_URL/);
  expect(() => parseEnv({ ...VALID_ENV, MAIL_FROM: 'not-an-email' })).toThrow(/MAIL_FROM/);
});

it('splits the optional trusted proxy list', () => {
  expect(parseEnv(VALID_ENV).TRUSTED_PROXIES).toEqual([]);
  expect(parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: ' 127.0.0.1, 10.0.0.1 , ' }).TRUSTED_PROXIES).toEqual([
    '127.0.0.1',
    '10.0.0.1',
  ]);
  expect(
    parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: '127.0.0.1, 10.0.0.0/8, ::1, 2001:db8::/32, ::ffff:10.0.0.0/104' })
      .TRUSTED_PROXIES,
  ).toEqual(['127.0.0.1', '10.0.0.0/8', '::1', '2001:db8::/32', '::ffff:10.0.0.0/104']);
});

it('rejects old placeholder and whitespace-only AUTH_SECRET values', () => {
  expect(() =>
    parseEnv({ ...VALID_ENV, AUTH_SECRET: 'dev-only-change-me-at-least-32-chars!!' }),
  ).toThrow(/AUTH_SECRET/);
  expect(() =>
    parseEnv({ ...VALID_ENV, AUTH_SECRET: 'replace-with-random-secret-at-least-32-chars' }),
  ).toThrow(/AUTH_SECRET/);
  expect(() =>
    parseEnv({ ...VALID_ENV, AUTH_SECRET: 'DEV-ONLY-CHANGE-ME-0123456789abcdef' }),
  ).toThrow(/AUTH_SECRET/);
  expect(() =>
    parseEnv({ ...VALID_ENV, AUTH_SECRET: ' '.repeat(32) }),
  ).toThrow(/AUTH_SECRET/);
});

it('rejects malformed TRUSTED_PROXIES entries and names TRUSTED_PROXIES', () => {
  for (const bad of ['not-an-ip', '10.0.0.999', '10.0.0.0/33', '2001:db8::/129', '::ffff:10.0.0.0/24', '10.0.0.1/abc', '10.0.0.1/1/2']) {
    expect(() => parseEnv({ ...VALID_ENV, TRUSTED_PROXIES: `127.0.0.1, ${bad}` })).toThrow(
      /TRUSTED_PROXIES/,
    );
  }
});
