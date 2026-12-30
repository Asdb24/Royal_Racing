import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { createLottery, drawLottery, submitBallotEntry } from '@/modules/ballot';
import {
  dbNow,
  seedBallotWorld,
  shiftLotteryPastClose,
  TEST_BALLOT_SECRET,
} from '@/modules/ballot/ballot-test-fixtures';
import { GET } from './route';

let testDb: Db;

vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return { ...actual, db: () => testDb };
});

beforeEach(async () => {
  testDb = await createTestDb();
});

describe('GET /api/ballots/[id]/proof', () => {
  it('returns 400 for invalid id, 404 before draw, and cacheable proof without PII after draw', async () => {
    const bad = await GET(new Request('http://localhost/api/ballots/abc/proof'), {
      params: Promise.resolve({ id: 'abc' }),
    });
    expect(bad.status).toBe(400);
    const zero = await GET(new Request('http://localhost/api/ballots/0/proof'), {
      params: Promise.resolve({ id: '0' }),
    });
    expect(zero.status).toBe(400);

    const fx = await seedBallotWorld(testDb);
    const now = await dbNow(testDb);
    const created = await createLottery(testDb, fx.admin, {
      raceDayId: fx.raceDayId,
      registrationOpensAt: new Date(now.getTime() - 60_000),
      registrationClosesAt: new Date(now.getTime() + 3_600_000),
    }, { masterSecret: TEST_BALLOT_SECRET });
    if (!created.ok) throw new Error('create failed');
    const lotteryId = created.value.lotteryId;

    await submitBallotEntry(testDb, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 2 });
    const preDraw = await GET(new Request(`http://localhost/api/ballots/${lotteryId}/proof`), {
      params: Promise.resolve({ id: String(lotteryId) }),
    });
    expect(preDraw.status).toBe(404);
    expect(preDraw.headers.get('cache-control')).toBe('no-store');

    await shiftLotteryPastClose(testDb, lotteryId);
    const drawn = await drawLottery(testDb, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
    expect(drawn.ok).toBe(true);

    const res = await GET(new Request(`http://localhost/api/ballots/${lotteryId}/proof`), {
      params: Promise.resolve({ id: String(lotteryId) }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
    const body = await res.text();
    expect(body).not.toMatch(/userId|user_id|email|orderId|order_id|seedSecretCiphertext|seed_secret_ciphertext|drawnByActorId|adm-real/);
    const json = JSON.parse(body);
    expect(json.lotteryId).toBe(lotteryId);
    expect(json.entries).toHaveLength(1);
  });
});
