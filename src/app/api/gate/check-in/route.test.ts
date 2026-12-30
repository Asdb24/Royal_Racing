import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const checkIn = vi.hoisted(() => vi.fn());
vi.mock('@/app/[locale]/gate/_actions/check-in-actions', () => ({ checkInTicketAction: checkIn }));

import { POST } from './route';

const body = new URLSearchParams({ raceDayId: '7', code: 'RR-1', scanId: 's-1', gate: 'A' }).toString();

function scan(headers: Record<string, string>, payload = body, url = 'https://races.example/api/gate/check-in'): Request {
  return new Request(url, {
    method: 'POST',
    body: payload,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(payload.length),
      host: 'races.example',
      ...headers,
    },
  });
}

beforeEach(() => {
  checkIn.mockReset();
  checkIn.mockResolvedValue({ status: 'result', nextScanId: 'n-1' });
  vi.unstubAllEnvs();
  // The address of the machine running the tests must not decide the outcome.
  vi.stubEnv('SITE_URL', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it('checks the ticket in and is never cached', async () => {
  const response = await POST(scan({ origin: 'https://races.example' }));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toMatchObject({ status: 'result' });
  expect((checkIn.mock.calls[0]![1] as FormData).get('code')).toBe('RR-1');
});

it.each([
  ['another site', { origin: 'https://evil.example' }],
  ['a missing origin', {}],
  ['an opaque origin', { origin: 'null' }],
  ['a cross-site request', { origin: 'https://races.example', 'sec-fetch-site': 'cross-site' }],
  ['a non-http origin', { origin: 'ws://races.example' }],
  ['unencrypted origin on https request', { origin: 'http://races.example' }],
  ['spoofed forwarded headers without TRUSTED_PROXIES', {
    host: 'app:3000',
    origin: 'https://evil.example',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'https',
  }],
])('refuses %s before anything is checked', async (_label, headers) => {
  expect((await POST(scan(headers as Record<string, string>))).status).toBe(403);
  expect(checkIn).not.toHaveBeenCalled();
});

it('refuses spoofed forwarded headers even when TRUSTED_PROXIES and x-forwarded-for are set', async () => {
  vi.stubEnv('TRUSTED_PROXIES', '10.0.0.0/8');
  expect((await POST(scan({
    host: 'app:3000',
    origin: 'https://evil.example',
    'x-forwarded-for': '1.2.3.4',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'https',
  }))).status).toBe(403);
  vi.stubEnv('SITE_URL', 'https://races.example');
  expect((await POST(scan({
    host: 'app:3000',
    origin: 'https://evil.example',
    'x-forwarded-for': '1.2.3.4',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'https',
  }))).status).toBe(403);
  expect(checkIn).not.toHaveBeenCalled();
});

it.each([
  ['no declared length', {}],
  ['a host in capitals', { host: 'RACES.EXAMPLE' }],
  ['a host with the default port', { host: 'races.example:443' }],
  ['SITE_URL behind proxies', {
    host: 'app:3000',
    'x-forwarded-host': 'evil.example',
    'x-forwarded-proto': 'http',
  }],
])('checks the ticket in with %s', async (_label, headers) => {
  if ('x-forwarded-host' in headers) vi.stubEnv('SITE_URL', 'https://races.example');
  const request = scan({ origin: 'https://races.example', ...headers } as Record<string, string>);
  request.headers.delete('content-length');
  expect((await POST(request)).status).toBe(200);
  expect(checkIn).toHaveBeenCalledOnce();
});

it('answers a body that breaks off instead of failing', async () => {
  const stream = new ReadableStream({ start: (controller) => controller.error(new Error('connection lost')) });
  const request = new Request('https://races.example/api/gate/check-in', {
    method: 'POST', body: stream, duplex: 'half',
    headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'races.example', origin: 'https://races.example' },
  } as RequestInit);
  expect((await POST(request)).status).toBe(400);
  expect(checkIn).not.toHaveBeenCalled();
});

it('refuses a page of the same host that was served without encryption', async () => {
  vi.stubEnv('SITE_URL', 'https://races.example');
  const response = await POST(scan({
    origin: 'http://races.example',
    'x-forwarded-proto': 'http',
  }));
  expect(response.status).toBe(403);
});

it('counts the bytes itself when the declared length is missing', async () => {
  const request = scan({ origin: 'https://races.example' }, `code=${'x'.repeat(20_000)}`);
  request.headers.delete('content-length');
  expect((await POST(request)).status).toBe(413);
  expect(checkIn).not.toHaveBeenCalled();
});

it('refuses a body that is too large or cannot be read', async () => {
  const origin = 'https://races.example';
  expect((await POST(scan({ origin }, `code=${'x'.repeat(20_000)}`))).status).toBe(413);
  expect((await POST(scan({ origin, 'content-type': 'text/plain' }))).status).toBe(400);
  expect(checkIn).not.toHaveBeenCalled();
});
