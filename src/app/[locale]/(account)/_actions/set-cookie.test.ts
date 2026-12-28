import { describe, expect, it } from 'vitest';
import { parseSetCookieHeaders } from './set-cookie';

describe('parseSetCookieHeaders', () => {
  it('decodes percent-encoded Better Auth signed session cookie values', () => {
    const raw = [
      'better-auth.session_token=abc123.sig%2Fpart%3D%3D; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax',
    ];
    const parsed = parseSetCookieHeaders(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({
      name: 'better-auth.session_token',
      value: 'abc123.sig/part==',
      options: {
        maxAge: 604800,
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
      },
    });
  });

  it('handles cookie deletion headers with Max-Age=0 and Expires', () => {
    const raw = [
      '__Secure-better-auth.session_token=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure; HttpOnly; SameSite=Lax',
    ];
    const parsed = parseSetCookieHeaders(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.name).toBe('__Secure-better-auth.session_token');
    expect(parsed[0]?.value).toBe('');
    expect(parsed[0]?.options.maxAge).toBe(0);
    expect(parsed[0]?.options.secure).toBe(true);
    expect(parsed[0]?.options.expires).toBeInstanceOf(Date);
    expect(parsed[0]?.options.expires?.toUTCString()).toBe('Thu, 01 Jan 1970 00:00:00 GMT');
  });

  it('handles multiple Set-Cookie headers including quoted values', () => {
    const raw = [
      'a="hello%20world"; Path=/; Partitioned; SameSite=None',
      'b=val=with=equals; Domain=127.0.0.1; Max-Age=60',
    ];
    const parsed = parseSetCookieHeaders(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.value).toBe('hello world');
    expect(parsed[0]?.options.partitioned).toBe(true);
    expect(parsed[0]?.options.sameSite).toBe('none');
    expect(parsed[1]?.value).toBe('val=with=equals');
    expect(parsed[1]?.options.domain).toBe('127.0.0.1');
    expect(parsed[1]?.options.maxAge).toBe(60);
  });
});
