import { expect, it } from 'vitest';
import { parseDatabaseEnv, parseEnv, readRevalidateSecret } from './env';

const VALID_DB = 'postgres://royal:royal@localhost:5433/royal';
const VALID_SITE = 'https://royal.example';

it('names DATABASE_URL when missing', () => {
  expect(() => parseEnv({ SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
});

it('lets database commands run without the web settings', () => {
  expect(parseDatabaseEnv({ DATABASE_URL: VALID_DB })).toEqual({ DATABASE_URL: VALID_DB });
  expect(() => parseDatabaseEnv({ SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
});

it('rejects malformed DATABASE_URL', () => {
  expect(() => parseEnv({ DATABASE_URL: 'abc', SITE_URL: VALID_SITE })).toThrow(/DATABASE_URL/);
});

it('rejects non-postgres DATABASE_URL protocol', () => {
  expect(() =>
    parseEnv({ DATABASE_URL: 'http://localhost:5433/royal', SITE_URL: VALID_SITE }),
  ).toThrow(/DATABASE_URL/);
});

it('names SITE_URL when missing', () => {
  expect(() => parseEnv({ DATABASE_URL: VALID_DB })).toThrow(/SITE_URL/);
});

it('rejects empty or malformed SITE_URL', () => {
  expect(() => parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: '   ' })).toThrow(/SITE_URL/);
  expect(() => parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'not-a-url' })).toThrow(/SITE_URL/);
});

it('rejects non-http SITE_URL protocols', () => {
  expect(() => parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'ftp://royal.example' })).toThrow(
    /SITE_URL/,
  );
  expect(() => parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'javascript:alert(1)' })).toThrow(
    /SITE_URL/,
  );
});

it('rejects SITE_URL with subpath, embedded credentials, query string, or hash fragment', () => {
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'http://localhost:3150/subpath' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'https://royal.example/a/b/' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'https://user:pass@royal.example' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'https://royal.example?x=1' }),
  ).toThrow(/SITE_URL/);
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'https://royal.example#top' }),
  ).toThrow(/SITE_URL/);
});

it('trims whitespace and strips trailing slashes on SITE_URL', () => {
  expect(
    parseEnv({ DATABASE_URL: `  ${VALID_DB}  `, SITE_URL: `  ${VALID_SITE}///  ` }),
  ).toEqual({
    DATABASE_URL: VALID_DB,
    SITE_URL: VALID_SITE,
  });
});

it('accepts http localhost SITE_URL for local runs', () => {
  expect(parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: 'http://localhost:3000/' })).toEqual({
    DATABASE_URL: VALID_DB,
    SITE_URL: 'http://localhost:3000',
  });
});

it('trims REVALIDATE_SECRET, enforces min 32 chars, and treats blank as undefined (C26)', () => {
  const validSecret = 'a'.repeat(32);
  expect(
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE, REVALIDATE_SECRET: `  ${validSecret}  ` }),
  ).toEqual({
    DATABASE_URL: VALID_DB,
    SITE_URL: VALID_SITE,
    REVALIDATE_SECRET: validSecret,
  });
  expect(
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE, REVALIDATE_SECRET: '   ' })
      .REVALIDATE_SECRET,
  ).toBeUndefined();
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE, REVALIDATE_SECRET: 'x' }),
  ).toThrow(/REVALIDATE_SECRET/);
  expect(() =>
    parseEnv({ DATABASE_URL: VALID_DB, SITE_URL: VALID_SITE, REVALIDATE_SECRET: 'x'.repeat(31) }),
  ).toThrow(/REVALIDATE_SECRET/);
  expect(readRevalidateSecret({ REVALIDATE_SECRET: `  ${validSecret}  ` })).toBe(validSecret);
  expect(readRevalidateSecret({ REVALIDATE_SECRET: 'x' })).toBeUndefined();
  expect(readRevalidateSecret({ REVALIDATE_SECRET: 'x'.repeat(31) })).toBeUndefined();
  expect(readRevalidateSecret({ REVALIDATE_SECRET: '   ' })).toBeUndefined();
  expect(readRevalidateSecret({})).toBeUndefined();
});
