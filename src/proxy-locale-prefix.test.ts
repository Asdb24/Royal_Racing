import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { entityExistsForPathMock } = vi.hoisted(() => ({
  entityExistsForPathMock: vi.fn<(pathname: string) => Promise<boolean>>(async () => true),
}));

vi.mock('./lib/entity-exists', () => ({ entityExistsForPath: entityExistsForPathMock }));

import proxy from './proxy';

afterEach(() => {
  entityExistsForPathMock.mockReset();
  entityExistsForPathMock.mockResolvedValue(true);
});

describe('proxy with the real next-intl middleware', () => {
  it('sends a wrongly cased language prefix to the lower-case address, missing or not', async () => {
    const cases = [
      ['/JA/venues/nonexistent?page=2', '/ja/venues/nonexistent?page=2'],
      ['/Vi/horses/nonexistent/', '/vi/horses/nonexistent'],
      ['/JA', '/ja'], ['///JA/venues', '/ja/venues'], ['//VI/horses/', '/vi/horses'],
      ['///EN/venues', '/venues'], ['///EN', '/'], ['/EN/JA/venues', '/ja/venues'], ['/en/en/venues', '/venues'],
    ] as const;
    for (const exists of [true, false]) {
      entityExistsForPathMock.mockResolvedValue(exists);
      for (const [from, to] of cases) {
        const response = await proxy(new NextRequest(`http://localhost:3170${from}`));
        expect(response.status, from).toBe(308);
        const location = new URL(response.headers.get('location') ?? '');
        expect(`${location.pathname}${location.search}`, from).toBe(to);
        expect(response.headers.get('x-middleware-rewrite'), from).toBeNull();
      }
    }
  });

  it('keeps private addresses out of caches and search also when it redirects or finds nothing', async () => {
    const headersFor = async (address: string) => {
      const { headers } = await proxy(new NextRequest(`http://localhost:3170${address}`));
      return [headers.get('cache-control'), headers.get('x-robots-tag')];
    };
    const secret = ['private, no-store, must-revalidate', 'noindex, nofollow'];
    for (const address of ['/JA/tickets', '/EN/reset?token=secret', '/VI/checkout/RR00000001', '/tickets/']) {
      expect(await headersFor(address), address).toEqual(secret);
    }
    expect(await headersFor('/JA/venues')).toEqual([null, null]);
    entityExistsForPathMock.mockResolvedValue(false);
    expect(await headersFor('/race-days/nonexistent')).toEqual(secret);
  });

  it('does not touch addresses that only start like a language', async () => {
    const response = await proxy(new NextRequest('http://localhost:3170/JAPAN'));
    expect(response.headers.get('location')).toBeNull();
  });

  it('takes the language from the address, not from a header a visitor sends', async () => {
    const response = await proxy(
      new NextRequest('http://localhost:3170/vi/venues/tokyo', {
        headers: { 'x-next-intl-locale': 'ja', 'x-rr-locale': 'ja' },
      }),
    );
    expect(response.headers.get('x-middleware-request-x-next-intl-locale')).not.toBe('ja');
    expect(response.headers.get('x-middleware-request-x-rr-locale')).toBe('vi');
  });

  it('drops internal headers a visitor sends to /api', async () => {
    const response = await proxy(
      new NextRequest('http://localhost:3170/api/nonexistent', {
        headers: { 'x-nonce': 'spoofed', 'x-next-intl-locale': 'ja', 'x-rr-locale': 'ja', 'x-rr-search': 'evil=1', accept: 'text/html' },
      }),
    );
    const kept = (response.headers.get('x-middleware-override-headers') ?? '').split(',');
    expect(kept).toContain('accept');
    // The request id is the server's own, for its logs.
    expect(kept.filter((name) => name.startsWith('x-'))).toEqual(['x-request-id']);
    expect(response.headers.get('content-security-policy')).toContain("'nonce-");
  });
});
