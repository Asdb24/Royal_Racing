import { describe, expect, it } from 'vitest';
import { localizedPath, normalizePath } from '@/i18n/paths';

describe('normalizePath', () => {
  it('normalizes root, trailing slashes, repeated slashes, backslashes, and dots', () => {
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('')).toBe('/');
    expect(normalizePath('/glossary/')).toBe('/glossary');
    expect(normalizePath('/a//b/')).toBe('/a/b');
    expect(normalizePath('/..//evil.com')).toBe('/evil.com');
    expect(normalizePath('\\glossary//')).toBe('/glossary');
    expect(normalizePath('/glossary\u0000/sub')).toBe('/glossary/sub');
  });

  it('preserves malformed percent-encoding without throwing', () => {
    expect(normalizePath('/%ZZ')).toBe('/%ZZ');
    expect(normalizePath('/%E0%A4%A/')).toBe('/%E0%A4%A');
  });
});

describe('localizedPath', () => {
  it('builds localized paths using normalizePath', () => {
    expect(localizedPath('en', '/')).toBe('/');
    expect(localizedPath('ja', '/')).toBe('/ja');
    expect(localizedPath('vi', '/glossary/')).toBe('/vi/glossary');
    expect(localizedPath('ja', '\\glossary//')).toBe('/ja/glossary');
  });
});
