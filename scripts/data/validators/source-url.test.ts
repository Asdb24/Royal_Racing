import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext } from './csv-reader.ts';
import { isHomepageUrl, validateSourceUrl } from './source-url.ts';

test('isHomepageUrl detects empty path without query string', () => {
  assert.equal(isHomepageUrl('https://example.com'), true);
  assert.equal(isHomepageUrl('https://example.com/'), true);
  assert.equal(isHomepageUrl('https://example.com/#history'), true);
  assert.equal(isHomepageUrl('http://www.example.org/'), true);
  assert.equal(isHomepageUrl('https://example.com/about'), false);
  assert.equal(isHomepageUrl('https://example.com/history.html'), false);
  assert.equal(isHomepageUrl('https://example.com/?page=history'), false);
  assert.equal(isHomepageUrl('https://en.wikipedia.org/wiki/Saratoga_Race_Course'), false);
  assert.equal(isHomepageUrl('not-a-url'), false);
});

test('validateSourceUrl rejects invalid, homepage, and optional blocked URLs', () => {
  const ctx = createContext();
  validateSourceUrl(ctx, 'test.csv', 2, 'https://example.com');
  validateSourceUrl(ctx, 'test.csv', 3, 'https://example.com/');
  validateSourceUrl(ctx, 'test.csv', 4, 'https://example.com/#section');
  validateSourceUrl(ctx, 'test.csv', 5, 'ftp://example.com/file');
  validateSourceUrl(ctx, 'test.csv', 6, 'https://www.bloodhorse.com/horse-racing/articles/1', {
    rejectBlockedDomain: true,
  });
  validateSourceUrl(ctx, 'test.csv', 7, 'https://www.bloodhorse.com/horse-racing/articles/1', {
    rejectBlockedDomain: false,
  });
  validateSourceUrl(ctx, 'test.csv', 8, 'https://example.com/about/history');
  validateSourceUrl(ctx, 'test.csv', 9, 'https://example.com/?id=42');

  assert.equal(ctx.errors.length, 5);
  assert.match(ctx.errors[0]!, /bare homepage/);
  assert.match(ctx.errors[1]!, /bare homepage/);
  assert.match(ctx.errors[2]!, /bare homepage/);
  assert.match(ctx.errors[3]!, /Invalid source_url/);
  assert.match(ctx.errors[4]!, /Blocked domain/);
});
