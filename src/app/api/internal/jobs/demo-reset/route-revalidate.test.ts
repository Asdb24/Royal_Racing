import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearEntityExistsCache,
  entityExistsGeneration,
  readEntityExists,
  rememberEntityExists,
} from '@/lib/entity-exists-cache';

const JOBS_SECRET = 'jobs-revalidate-secret-0123456789abcd';

const mocks = vi.hoisted(() => ({
  demoMode: true,
  revalidateTag: vi.fn(),
  runDemoReset: vi.fn(),
  readDemoLastResetAt: vi.fn(),
  revalidateContentTags: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidateTag: mocks.revalidateTag,
  unstable_cache: (fn: unknown) => fn,
}));

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server');
  return {
    ...actual,
    connection: async () => {},
  };
});

vi.mock('@/env', () => ({
  env: () => ({ JOBS_SECRET, DEMO_MODE: mocks.demoMode }),
}));

vi.mock('@/db/client', () => ({
  db: () => ({}),
}));

vi.mock('@/modules/demo', () => ({
  runDemoReset: mocks.runDemoReset,
  readDemoLastResetAt: mocks.readDemoLastResetAt,
}));

vi.mock('@/lib/page-data', async () => {
  const actual = await vi.importActual<typeof import('@/lib/page-data')>('@/lib/page-data');
  return {
    ...actual,
    revalidateContentTags: (...args: Parameters<typeof actual.revalidateContentTags>) => {
      mocks.revalidateContentTags(...args);
      return actual.revalidateContentTags(...args);
    },
  };
});

import { POST } from './route';

function makePost(headers: Record<string, string>) {
  return new Request('http://localhost/api/internal/jobs/demo-reset', { method: 'POST', headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearEntityExistsCache();
  mocks.demoMode = true;
  mocks.readDemoLastResetAt.mockResolvedValue(null);
  mocks.runDemoReset.mockResolvedValue({
    ok: true,
    value: {
      deletedOrders: 1,
      deletedExpiredDemoUsers: 0,
      deletedStaleRealUsers: 0,
      skippedActiveCheckouts: 0,
      invoiceCounterReset: false,
      contentRestored: true,
      lastResetAt: new Date().toISOString(),
    },
  });
});

describe('demo reset POST route cache revalidation', () => {
  it('revalidates content tags and clears cached missing addresses after a successful reset', async () => {
    rememberEntityExists('race-days/demo-day', false, entityExistsGeneration());
    expect(readEntityExists('race-days/demo-day')).toBe(false);

    const res = await POST(makePost({ authorization: `Bearer ${JOBS_SECRET}` }));
    expect(res.status).toBe(200);
    expect(mocks.revalidateContentTags).toHaveBeenCalledTimes(1);
    expect(mocks.revalidateContentTags).toHaveBeenCalledWith();
    expect(mocks.revalidateTag).toHaveBeenCalled();
    expect(readEntityExists('race-days/demo-day')).toBeUndefined();
  });

  it('leaves cached addresses intact when the reset is refused, locked, or skipped', async () => {
    rememberEntityExists('race-days/demo-day', false, entityExistsGeneration());

    mocks.demoMode = false;
    expect((await POST(makePost({ authorization: `Bearer ${JOBS_SECRET}` }))).status).toBe(404);

    mocks.demoMode = true;
    expect((await POST(makePost({ authorization: 'Bearer wrong-secret' }))).status).toBe(401);

    mocks.runDemoReset.mockResolvedValueOnce({ ok: false, error: 'ALREADY_RUNNING' });
    expect((await POST(makePost({ authorization: `Bearer ${JOBS_SECRET}` }))).status).toBe(409);

    mocks.readDemoLastResetAt.mockResolvedValueOnce(new Date());
    const skipped = await POST(
      makePost({ authorization: `Bearer ${JOBS_SECRET}`, 'x-rr-scheduler': '1' }),
    );
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toMatchObject({ skipped: true });

    expect(mocks.revalidateContentTags).not.toHaveBeenCalled();
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
    expect(readEntityExists('race-days/demo-day')).toBe(false);
  });
});
