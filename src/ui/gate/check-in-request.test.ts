import { afterEach, expect, it, vi } from 'vitest';
import { sendCheckIn } from './check-in-request';

const input = { raceDayId: 7, slug: 'tokyo', gate: 'A', code: 'RR-1', scanId: 's-1', locale: 'en' };

afterEach(() => vi.unstubAllGlobals());

it('gives up when the server never answers', async () => {
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
    }));
  await expect(sendCheckIn(input, new AbortController(), 20)).rejects.toThrow('aborted');
});

it.each([
  ['a server error', new Response('{}', { status: 500 })],
  ['a page that is not a check-in result', new Response('{"ok":true}')],
  ['a captive portal page', new Response('<html></html>')],
])('treats %s as no answer', async (_label, response) => {
  vi.stubGlobal('fetch', async () => response);
  await expect(sendCheckIn(input, new AbortController())).rejects.toThrow();
});
