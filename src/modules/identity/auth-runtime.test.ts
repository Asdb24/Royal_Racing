import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import { getSharedAuth, getViewer } from './runtime';

const TEST_SECRET = 'shared-auth-test-secret-0123456789abcd';
const SITE_URL = 'http://localhost:3000';

describe('shared Better Auth runtime instance', () => {
  it('reuses a single auth instance per db and config across getSharedAuth and getViewer', async () => {
    const db = await createTestDb();
    const opts = { secret: TEST_SECRET, siteUrl: SITE_URL, trustedProxies: [] };

    const a = getSharedAuth(db, opts);
    const b = getSharedAuth(db, opts);
    expect(b).toBe(a);

    expect(await getViewer(db, new Headers(), opts)).toBeNull();
    expect(getSharedAuth(db, opts)).toBe(a);

    const otherConfig = getSharedAuth(db, {
      secret: TEST_SECRET,
      siteUrl: SITE_URL,
      trustedProxies: ['10.0.0.1'],
    });
    expect(otherConfig).not.toBe(a);
  });
});
