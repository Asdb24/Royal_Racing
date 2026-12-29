import { afterEach, describe, expect, it, vi } from 'vitest';
import { notifyCacheRevalidation } from './revalidate';

const VALID_SECRET = 'my-secret-value-0123456789abcdef';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('notifyCacheRevalidation', () => {
  it('skips when SITE_URL or REVALIDATE_SECRET is not set', async () => {
    vi.stubEnv('SITE_URL', undefined);
    vi.stubEnv('REVALIDATE_SECRET', undefined);
    const fetchMock = vi.fn();
    const skipped = { status: 'skipped', reason: 'not_configured' };
    const files = [{ file: 'venues.csv' }];
    expect(await notifyCacheRevalidation(files, { secret: VALID_SECRET, fetchImpl: fetchMock })).toEqual(skipped);
    expect(await notifyCacheRevalidation(files, { siteUrl: 'http://127.0.0.1:3110', fetchImpl: fetchMock })).toEqual(skipped);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts resolved tags with the secret header', async () => {
    const fetchMock = vi.fn(async () => new Response('{"revalidated":["venues"]}', { status: 200 }));
    const res = await notifyCacheRevalidation([{ file: 'venues.csv' }], {
      siteUrl: 'http://127.0.0.1:3110/',
      secret: VALID_SECRET,
      fetchImpl: fetchMock,
    });
    expect(res).toEqual({ status: 'revalidated', tags: ['venues'] });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:3110/api/internal/revalidate',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-revalidate-secret': VALID_SECRET,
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
      secret: VALID_SECRET,
      fetchImpl: fetchMock,
    });
    expect(res.status).toBe('unreachable');
  });
});
