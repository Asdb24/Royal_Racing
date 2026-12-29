import { describe, expect, it } from 'vitest';
import { safeNext } from './safe-next';

describe('safeNext', () => {
  const rejectedCases: Array<[string, unknown]> = [
    ['absolute https URL', 'https://evil.example'],
    ['absolute http URL', 'http://evil.example/path'],
    ['protocol-relative URL', '//evil.example'],
    ['triple slash', '///evil.example'],
    ['backslash after slash', '/\\evil.example'],
    ['tab between slashes', '/\t/evil.example'],
    ['newline inside path', '/\n/evil.example'],
    ['carriage return inside path', '/\r/evil.example'],
    ['null byte', '/help\u0000'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,hi'],
    ['schemeless host with colon', 'https:evil.example'],
    ['empty string', ''],
    ['whitespace only', '   '],
    ['leading space before slash', ' /help'],
    ['undefined', undefined],
    ['null', null],
    ['number', 42],
    ['array of strings', ['/a', '/b']],
    ['object', { pathname: '/a' }],
    ['dot-dot double slash', '/..//evil.example'],
    ['percent-encoded slash', '/%2f/evil.example'],
    ['percent-encoded uppercase slash', '/%2Fevil.example'],
    ['percent-encoded backslash', '/%5cevil.example'],
    ['double-encoded slashes', '/%252f%252fevil.example'],
    ['double-encoded backslash', '/%255cevil.example'],
    ['double-encoded tab', '/%2509/evil.example'],
    ['encoded CRLF in query', '/help?a=%0d%0aSet-Cookie:x=1'],
    ['encoded CRLF in hash', '/help#%0d%0aLocation:https://evil.example'],
    ['internal double slash after dot-dot', '/a/b/..//evil.example'],
    ['backslash later in path', '/a\\b'],
    ['invalid percent encoding', '/%E0%A4%A'],
    ['overlong path', `/${'a'.repeat(2050)}`],
  ];

  it.each(rejectedCases)('rejects %s and returns /', (_label, value) => {
    expect(safeNext(value)).toBe('/');
  });

  const acceptedCases: string[] = [
    '/',
    '/help',
    '/ja/race-days/x?stand=main#stand-main',
    '/vi/account#devices',
    '/#how-to-buy',
    '/ja/help?tab=1#keyboard',
    '/race-days/tokyo-2027-05-30?from=season&page=2#stand-finish',
  ];

  it.each(acceptedCases)('preserves internal path %s', (value) => {
    expect(safeNext(value)).toBe(value);
  });
});
