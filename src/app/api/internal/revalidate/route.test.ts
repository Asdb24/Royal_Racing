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

async function postRevalidate(init: RequestInit): Promise<Response> {
  const { POST } = await import('./route');
  return POST(
    new Request('http://127.0.0.1:3110/api/internal/revalidate', {
      method: 'POST',
      ...init,
    }),
  );
}

describe('POST /api/internal/revalidate auth', () => {
  it('returns 403 when REVALIDATE_SECRET is unset or whitespace-only', async () => {
    delete process.env.REVALIDATE_SECRET;
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'anything' } })).status).toBe(403);
    process.env.REVALIDATE_SECRET = '   ';
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': '   ' } })).status).toBe(403);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('returns 403 for mismatched or different-length secret headers', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'wrong-secret' } })).status).toBe(403);
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'short' } })).status).toBe(403);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('trims expected env secret and provided header before matching', async () => {
    process.env.REVALIDATE_SECRET = ' my-secret ';
    const res = await postRevalidate({
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-revalidate-secret': 'my-secret',
      },
      body: JSON.stringify({ tags: ['races'] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: ['races'] });
  });
});

describe('POST /api/internal/revalidate payload handling', () => {
  it('revalidates specified tags and allows empty body without content-type', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    const tagged = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': 'expected-secret-token',
      },
      body: JSON.stringify({ tags: ['races', 'venues'] }),
    });
    expect(tagged.status).toBe(200);
    expect(await tagged.json()).toEqual({ revalidated: ['races', 'venues'] });
    expect(revalidateContentTagsMock).toHaveBeenCalledWith(['races', 'venues']);

    const empty = await postRevalidate({
      headers: { 'x-revalidate-secret': 'expected-secret-token' },
    });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ revalidated: ['races', 'venues', 'horses'] });
  });

  it('returns 400 for invalid tag names and 415 for non-empty non-JSON content-type', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    const invalid = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': 'expected-secret-token',
      },
      body: JSON.stringify({ tags: ['invalid-tag'] }),
    });
    expect(invalid.status).toBe(400);

    const wrongType = await postRevalidate({
      headers: {
        'content-type': 'text/plain',
        'x-revalidate-secret': 'expected-secret-token',
      },
      body: '{"tags":["races"]}',
    });
    expect(wrongType.status).toBe(415);
    expect(await wrongType.json()).toEqual({ error: 'unsupported_media_type' });
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/internal/revalidate body size limits', () => {
  it('returns 413 for 1 MB valid JSON and 2 MB invalid payloads', async () => {
    process.env.REVALIDATE_SECRET = 'expected-secret-token';
    const padded = JSON.stringify({ tags: ['races'], pad: 'a'.repeat(1024 * 1024) });
    const res1 = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': 'expected-secret-token',
      },
      body: padded,
    });
    expect(res1.status).toBe(413);
    expect(await res1.json()).toEqual({ error: 'payload_too_large' });

    const res2 = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': 'expected-secret-token',
      },
      body: 'x'.repeat(2 * 1024 * 1024),
    });
    expect(res2.status).toBe(413);
    expect(await res2.json()).toEqual({ error: 'payload_too_large' });
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });
});
