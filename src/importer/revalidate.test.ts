import { describe, expect, it, vi } from 'vitest';
import { notifyCacheRevalidation } from './revalidate';

describe('notifyCacheRevalidation', () => {
  it('skips when SITE_URL or REVALIDATE_SECRET is not set', async () => {
    const fetchMock = vi.fn();
    const res = await notifyCacheRevalidation([{ file: 'venues.csv' }], {
      siteUrl: undefined,
      secret: 'secret',
      fetchImpl: fetchMock,
    });
    expect(res).toEqual({ status: 'skipped', reason: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts resolved tags with the secret header', async () => {
    const fetchMock = vi.fn(async () => new Response('{"revalidated":["venues"]}', { status: 200 }));
    const res = await notifyCacheRevalidation([{ file: 'venues.csv' }], {
      siteUrl: 'http://127.0.0.1:3110/',
      secret: 'my-secret',
      fetchImpl: fetchMock,
    });
    expect(res).toEqual({ status: 'revalidated', tags: ['venues'] });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:3110/api/internal/revalidate',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-revalidate-secret': 'my-secret',
        },
        body: JSON.stringify({ tags: ['venues'] }),
      }),
    );
  });

  it('returns offline status when the web server cannot be reached', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const res = await notifyCacheRevalidation([{ file: 'horses.csv' }], {
      siteUrl: 'http://127.0.0.1:3110',
      secret: 'my-secret',
      fetchImpl: fetchMock,
    });
    expect(res.status).toBe('unreachable');
  });
});
