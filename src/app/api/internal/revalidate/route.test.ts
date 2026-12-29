import { afterEach, describe, expect, it, vi } from 'vitest';

const revalidateContentTagsMock = vi.fn((tags?: readonly string[]) =>
  tags && tags.length > 0 ? [...tags] : ['races', 'venues', 'horses'],
);

vi.mock('@/lib/page-data', () => ({
  ALL_CONTENT_CACHE_TAGS: ['races', 'venues', 'horses'],
  revalidateContentTags: revalidateContentTagsMock,
}));

const ORIGINAL_SECRET = process.env.REVALIDATE_SECRET;
const ORIGINAL_AUTH_SECRET = process.env.AUTH_SECRET;

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.REVALIDATE_SECRET;
  else process.env.REVALIDATE_SECRET = ORIGINAL_SECRET;
  if (ORIGINAL_AUTH_SECRET === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = ORIGINAL_AUTH_SECRET;
  vi.clearAllMocks();
});

async function postRevalidate(init: RequestInit & { duplex?: 'half' }): Promise<Response> {
  const { POST } = await import('./route');
  return POST(
    new Request('http://127.0.0.1:3110/api/internal/revalidate', {
      method: 'POST',
      ...init,
    }),
  );
}

const TEST_REVALIDATE_SECRET = 'revalidate-route-secret-0123456789abcdef';

describe('POST /api/internal/revalidate auth', () => {
  it('returns 403 when REVALIDATE_SECRET is unset, whitespace-only, shorter than 32 chars, or shared (C26)', async () => {
    delete process.env.REVALIDATE_SECRET;
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'anything' } })).status).toBe(403);
    process.env.REVALIDATE_SECRET = '   ';
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': '   ' } })).status).toBe(403);
    process.env.REVALIDATE_SECRET = 'a'.repeat(31);
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'a'.repeat(31) } })).status).toBe(403);
    process.env.AUTH_SECRET = TEST_REVALIDATE_SECRET;
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': TEST_REVALIDATE_SECRET } })).status).toBe(403);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('returns 403 for mismatched or different-length secret headers', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'wrong-secret' } })).status).toBe(403);
    expect((await postRevalidate({ headers: { 'x-revalidate-secret': 'short' } })).status).toBe(403);
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('trims expected env secret and provided header before matching', async () => {
    process.env.REVALIDATE_SECRET = ` ${TEST_REVALIDATE_SECRET} `;
    const res = await postRevalidate({
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: JSON.stringify({ tags: ['races'] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: ['races'] });
  });
});

describe('POST /api/internal/revalidate payload handling', () => {
  it('revalidates specified tags and allows empty body without content-type', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    const tagged = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: JSON.stringify({ tags: ['races', 'venues'] }),
    });
    expect(tagged.status).toBe(200);
    expect(await tagged.json()).toEqual({ revalidated: ['races', 'venues'] });
    expect(revalidateContentTagsMock).toHaveBeenCalledWith(['races', 'venues']);

    const empty = await postRevalidate({
      headers: { 'x-revalidate-secret': TEST_REVALIDATE_SECRET },
    });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ revalidated: ['races', 'venues', 'horses'] });
  });

  it('returns 400 for invalid tag names and 415 for non-empty non-JSON content-type', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    const invalid = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: JSON.stringify({ tags: ['invalid-tag'] }),
    });
    expect(invalid.status).toBe(400);

    const wrongType = await postRevalidate({
      headers: {
        'content-type': 'text/plain',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: '{"tags":["races"]}',
    });
    expect(wrongType.status).toBe(415);
    expect(await wrongType.json()).toEqual({ error: 'unsupported_media_type' });
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('returns 415 for text/plain whitespace-only body (C24)', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    const res = await postRevalidate({
      headers: {
        'content-type': 'text/plain',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: '   \n',
    });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: 'unsupported_media_type' });
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/internal/revalidate body size limits', () => {
  it('returns 413 for 1 MB valid JSON and 2 MB invalid payloads', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    const padded = JSON.stringify({ tags: ['races'], pad: 'a'.repeat(1024 * 1024) });
    const res1 = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: padded,
    });
    expect(res1.status).toBe(413);
    expect(res1.headers.get('cache-control')).toBe('no-store');
    expect(await res1.json()).toEqual({ error: 'payload_too_large' });

    const res2 = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: 'x'.repeat(2 * 1024 * 1024),
    });
    expect(res2.status).toBe(413);
    expect(res2.headers.get('cache-control')).toBe('no-store');
    expect(await res2.json()).toEqual({ error: 'payload_too_large' });
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });

  it('returns 413 when streaming body exceeds 4096 bytes without Content-Length (C30)', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('a'.repeat(2048)));
        controller.enqueue(encoder.encode('b'.repeat(2049)));
        controller.close();
      },
    });
    const res = await postRevalidate({
      headers: {
        'content-type': 'application/json',
        'x-revalidate-secret': TEST_REVALIDATE_SECRET,
      },
      body: stream,
      duplex: 'half',
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'payload_too_large' });
    expect(revalidateContentTagsMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/internal/revalidate response headers', () => {
  it('sets Cache-Control: no-store on all responses (403, 415, 400, 200)', async () => {
    process.env.REVALIDATE_SECRET = TEST_REVALIDATE_SECRET;
    const r403 = await postRevalidate({ headers: { 'x-revalidate-secret': 'wrong' } });
    expect(r403.status).toBe(403);
    expect(r403.headers.get('cache-control')).toBe('no-store');

    const r415 = await postRevalidate({
      headers: { 'x-revalidate-secret': TEST_REVALIDATE_SECRET, 'content-type': 'text/plain' },
      body: '{}',
    });
    expect(r415.status).toBe(415);
    expect(r415.headers.get('cache-control')).toBe('no-store');

    const r400 = await postRevalidate({
      headers: { 'x-revalidate-secret': TEST_REVALIDATE_SECRET, 'content-type': 'application/json' },
      body: JSON.stringify({ tags: ['bad'] }),
    });
    expect(r400.status).toBe(400);
    expect(r400.headers.get('cache-control')).toBe('no-store');

    const r200 = await postRevalidate({
      headers: { 'x-revalidate-secret': TEST_REVALIDATE_SECRET },
    });
    expect(r200.status).toBe(200);
    expect(r200.headers.get('cache-control')).toBe('no-store');
  });
});
