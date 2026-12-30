import { expect, it } from 'vitest';
import { localizedHref } from './paths';

it.each([
  ['en', '/tickets?cancelled=T23456789ABC', '/tickets?cancelled=T23456789ABC'],
  ['ja', '/tickets/T23456789ABC/cancel?changed=1', '/ja/tickets/T23456789ABC/cancel?changed=1'],
  ['vi', '/tickets', '/vi/tickets'],
  ['vi', '//evil.example/x?a=1', '/vi/evil.example/x?a=1'],
  ['en', '/venues#map', '/venues#map'],
  ['ja', '/venues#map', '/ja/venues#map'],
  ['vi', '/venues?a=1#map', '/vi/venues?a=1#map'],
  ['ja', '/venues#sec?k=v', '/ja/venues#sec?k=v'],
  ['en', '/admin/users?q=a?b&page=2', '/admin/users?q=a?b&page=2'],
] as const)('keeps the query and hash for %s %s', (locale, href, expected) => {
  expect(localizedHref(locale, href)).toBe(expected);
});
