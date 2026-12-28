import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, payments, raceDays } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { startCheckout } from './checkout';
import { GatewayUnavailableError } from './gateway-errors';
import { resetPhase4State } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const sim = createSimulatorGateway({ secret: 'x'.repeat(40), siteUrl: 'http://127.0.0.1' });

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 240 * 3_600_000) })
    .where(eq(raceDays.id, fx.raceDayId));
});

describe('startCheckout gateway outage handling', () => {
  it('H: returns GATEWAY_UNAVAILABLE on gateway outage, keeps order pending, and allows immediate retry', async () => {
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!],
      locale: 'ja',
    });
    if (!held.ok) throw new Error('hold failed');

    const failingGateway = {
      ...sim,
      start: async () => {
        throw new Error('ECONNREFUSED');
      },
    };
    const input = {
      userId: fx.userIds[0]!,
      orderCode: held.value.code,
      gateway: 'simulator' as const,
      locale: 'en' as const,
      returnUrl: 'http://127.0.0.1/orders/outage',
    };

    const outageResult = await startCheckout(db, { simulator: failingGateway }, input);
    expect(outageResult).toEqual({ ok: false, error: 'GATEWAY_UNAVAILABLE' });
    expect((await db.select().from(orders))[0]?.status).toBe('pending');

    const retryResult = await startCheckout(db, { simulator: sim }, input);
    expect(retryResult.ok).toBe(true);
  });
});

describe('startCheckout outage log redaction and programming errors', () => {
  it('redacts secrets in outage logs and still throws programming errors', async () => {
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!],
      locale: 'en',
    });
    if (!held.ok) throw new Error('hold failed');
    const input = {
      userId: fx.userIds[0]!,
      orderCode: held.value.code,
      gateway: 'simulator' as const,
      locale: 'en' as const,
      returnUrl: 'http://127.0.0.1/orders/outage',
    };

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const leakyGateway = {
        ...sim,
        start: async () => {
          throw new Error('ETIMEDOUT sk_test_secret_leak_999 Bearer tok_secret_abc');
        },
      };
      expect(await startCheckout(db, { simulator: leakyGateway }, input)).toEqual({
        ok: false,
        error: 'GATEWAY_UNAVAILABLE',
      });
      const logged = errSpy.mock.calls.flat().join(' ');
      expect(logged).not.toContain('sk_test_secret_leak_999');
      expect(logged).not.toContain('tok_secret_abc');
    } finally {
      errSpy.mockRestore();
    }

    for (const bug of [new TypeError('cannot read property'), new RangeError('bad arg'), new Error('unexpected null pointer')]) {
      const buggyGateway = {
        ...sim,
        start: async () => {
          throw bug;
        },
      };
      await expect(startCheckout(db, { simulator: buggyGateway }, input)).rejects.toBe(bug);
    }
    const payRows = await db.select().from(payments).where(eq(payments.orderId, held.value.orderId));
    expect(payRows.every((p) => p.status === 'expired')).toBe(true);
    expect((await db.select().from(orders))[0]?.status).toBe('pending');
  });
});

describe('startCheckout orphaned checkout session handling', () => {
  it('records gateway_ref on orphaned checkout session when payment expires mid-flight', async () => {
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    if (!held.ok) throw new Error('hold failed');
    const expiringMidFlight = {
      ...sim,
      start: async () => {
        await db.update(payments).set({ status: 'expired' }).where(eq(payments.orderId, held.value.orderId));
        return { ref: 'cs_orphan_midflight', url: 'http://127.0.0.1/pay/orphan' };
      },
    };
    const res = await startCheckout(db, { simulator: expiringMidFlight }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: 'http://127.0.0.1/orders/orphan',
    });
    expect(res).toEqual({ ok: false, error: 'EXPIRED' });
    const [pRow] = await db.select().from(payments).where(eq(payments.orderId, held.value.orderId));
    expect(pRow?.gatewayRef).toBe('cs_orphan_midflight');
    const expJobs = await db.select().from(outbox).where(eq(outbox.kind, 'expire_payment'));
    expect(expJobs.some((j) => j.payload.gatewayRef === 'cs_orphan_midflight')).toBe(true);
  });

  it('records orphanGatewayRef even if payment was marked expired before GatewayUnavailableError cleanup', async () => {
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    if (!held.ok) throw new Error('hold failed');
    const throwingWithOrphan = {
      ...sim,
      start: async () => {
        await db.update(payments).set({ status: 'expired' }).where(eq(payments.orderId, held.value.orderId));
        throw new GatewayUnavailableError('missing url', { orphanGatewayRef: 'cs_orphan_err' });
      },
    };
    const res = await startCheckout(db, { simulator: throwingWithOrphan }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: 'http://127.0.0.1/orders/orphan2',
    });
    expect(res).toEqual({ ok: false, error: 'GATEWAY_UNAVAILABLE' });
    const [pRow] = await db.select().from(payments).where(eq(payments.orderId, held.value.orderId));
    expect(pRow?.status).toBe('expired');
    expect(pRow?.gatewayRef).toBe('cs_orphan_err');
  });
});
