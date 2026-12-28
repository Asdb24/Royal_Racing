import { describe, expect, it } from 'vitest';
import { formatSourceDomain } from './source-link';

describe('formatSourceDomain', () => {
  it('strips www. and returns hostname for valid http(s) URLs', () => {
    expect(formatSourceDomain('https://www.jra.go.jp/keiba/program/2027/')).toBe('jra.go.jp');
    expect(formatSourceDomain('https://japanracing.jp/en/racing/')).toBe('japanracing.jp');
    expect(formatSourceDomain('http://en.wikipedia.org/wiki/Tokyo_Racecourse')).toBe('en.wikipedia.org');
  });

  it('returns null for non-http(s) or malformed URLs', () => {
    expect(formatSourceDomain('javascript:alert(1)')).toBeNull();
    expect(formatSourceDomain('data:text/html,hi')).toBeNull();
    expect(formatSourceDomain('not a url')).toBeNull();
    expect(formatSourceDomain('')).toBeNull();
  });

  it('returns null for URLs with embedded userinfo credentials', () => {
    expect(formatSourceDomain('https://user:pass@example.com/')).toBeNull();
    expect(formatSourceDomain('https://user@example.com/')).toBeNull();
  });
});
