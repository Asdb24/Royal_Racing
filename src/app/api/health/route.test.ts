import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('GET /api/health', () => {
  it('returns 200 ok with no-store without touching the database', async () => {
    const prevDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const res = await GET();
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ status: 'ok' });
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    }
  });
});
