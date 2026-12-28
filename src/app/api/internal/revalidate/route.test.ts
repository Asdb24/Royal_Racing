import { afterEach, describe, expect, it, vi } from 'vitest';

const revalidateContentTagsMock = vi.fn((tags?: readonly string[]) =>
  tags && tags.length > 0 ? [...tags] : ['races', 'venues', 'horses'],
);

vi.mock('@/lib/page-data', () => ({
  ALL_CONTENT_CACHE_TAGS: ['races', 'venues', 'horses'],
  revalidateContentTags: revalidateContentTagsMock,
}));

const ORIGINAL_SECRET = process.env.REVALIDATE_SECRET;

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.REVALIDATE_SECRET;
  else process.env.REVALIDATE_SECRET = ORIGINAL_SECRET;
  vi.clearAllMocks();
});

describe('POST /api/internal/revalidate', () => {
  it('returns 403 when REVALIDATE_SECRET is unset', async () => {
    delete process.env.REVALIDATE_SECRET;
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://127.0.0.1:3110/api/internal/revalidate', {
        method: 'POST',
        headers: { 'x-revalidate-secret': 'anything' },
      }),
    );
    expect(res.status).toBe(403);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('returns 403 when secret header does not match', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://127.0.0.1:3110/api/internal/revalidate', {
        method: 'POST',
        headers: { 'x-revalidate-secret': 'wrong-secret' },
      }),
    );
    expect(res.status).toBe(403);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid tag names', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://127.0.0.1:3110/api/internal/revalidate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-revalidate-secret': 'expected-secret-token',
        },
        body: JSON.stringify({ tags: ['invalid-tag'] }),
      }),
    );
    expect(res.status).toBe(400);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('revalidates specified tags when secret matches', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    const { POST } = await import('./route');
    const res = await POST(
      new Request('http://127.0.0.1:3110/api/internal/revalidate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-revalidate-secret': 'expected-secret-token',
        },
        body: JSON.stringify({ tags: ['races', 'venues'] }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: ['races', 'venues'] });
    expect(revalidateContentTagsMock).toHaveBeenCalledWith(['races', 'venues']);
  });
});
