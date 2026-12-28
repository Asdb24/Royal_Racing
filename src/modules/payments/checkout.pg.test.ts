import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { addOns, outbox, payments, raceDayAddOns } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { race, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { startCheckout } from './checkout';
import { getOrderView } from './order-view';
import { resetPhase4State } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const sim = createSimulatorGateway({
  secret: 'checkout-sim-secret-0123456789abcdef',
  siteUrl: 'http://localhost:3000',
});

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 25);
});

afterAll(async () => {
  await pgDb.drop();
});

describe('startCheckout session, add-on, and rate-limit rules', () => {
  it('bắt đầu thanh toán hai lần cho một đơn: huỷ phiên trước, chỉ một phiên open', async () => {
    const held = await holdSeats(db, {
      userId: fx.userIds[0]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!],
      locale: 'en',
    });
    expect(held.ok).toBe(true);
    if (!held.ok) return;

    const first = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator',
      locale: 'en', returnUrl: `http://localhost:3000/orders/${held.value.code}`,
    });
    const second = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: held.value.code, gateway: 'simulator',
      locale: 'en', returnUrl: `http://localhost:3000/orders/${held.value.code}`,
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    const rows = await db.select().from(payments).where(eq(payments.orderId, held.value.orderId));
    expect(rows).toHaveLength(2);
    expect(rows.filter((p) => p.status === 'open')).toHaveLength(1);
    expect(rows.filter((p) => p.status === 'expired')).toHaveLength(1);
    const expireJobs = await db.select().from(outbox).where(eq(outbox.kind, 'expire_payment'));
    expect(expireJobs).toHaveLength(1);
  });

  it('suất đỗ xe cuối cùng, 20 người: đúng một người được', async () => {
    const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車券', nameVi: 'Đỗ xe' }).returning();
    const [rdao] = await db.insert(raceDayAddOns).values({
      raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 1000, currency: 'JPY', capacity: 1,
    }).returning();

    const codes: string[] = [];
    for (let i = 0; i < 20; i++) {
      const h = await holdSeats(db, {
        userId: fx.userIds[i]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[i]!], locale: 'en',
      });
      if (!h.ok) throw new Error('hold failed');
      codes.push(h.value.code);
    }

    const results = await race(pgDb.pool, 20, (cdb, i) =>
      startCheckout(cdb, { simulator: sim }, {
        userId: fx.userIds[i]!, orderCode: codes[i]!, gateway: 'simulator',
        locale: 'en', returnUrl: `http://localhost:3000/orders/${codes[i]!}`,
        addOns: [{ raceDayAddOnId: rdao!.id, quantity: 1 }],
      }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === 'ADD_ON_SOLD_OUT')).toHaveLength(19);
  });
});

describe('startCheckout availability, rate limit, and isolation', () => {
  it('không có khoá Stripe: trả GATEWAY_UNAVAILABLE', async () => {
    const h = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    const res = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: h.value.code, gateway: 'stripe',
      locale: 'en', returnUrl: `http://localhost:3000/orders/${h.value.code}`,
    });
    expect(res).toEqual({ ok: false, error: 'GATEWAY_UNAVAILABLE' });
  });

  it('giới hạn 10 lần bắt đầu thanh toán mỗi phút mỗi tài khoản', async () => {
    const h = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    for (let i = 0; i < 10; i++) {
      const okRes = await startCheckout(db, { simulator: sim }, {
        userId: fx.userIds[0]!, orderCode: h.value.code, gateway: 'simulator',
        locale: 'en', returnUrl: `http://localhost:3000/orders/${h.value.code}`,
      });
      expect(okRes.ok).toBe(true);
    }
    const eleventh = await startCheckout(db, { simulator: sim }, {
      userId: fx.userIds[0]!, orderCode: h.value.code, gateway: 'simulator',
      locale: 'en', returnUrl: `http://localhost:3000/orders/${h.value.code}`,
    });
    expect(eleventh).toEqual({ ok: false, error: 'TOO_MANY_REQUESTS' });
  });

  it('getOrderView của người khác trả null giống hệt không tồn tại', async () => {
    const h = await holdSeats(db, {
      userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    });
    expect(h.ok).toBe(true);
    if (!h.ok) return;
    expect(await getOrderView(db, { userId: fx.userIds[1]!, code: h.value.code })).toBeNull();
    expect(await getOrderView(db, { userId: fx.userIds[1]!, code: 'RRZZZZZZZZ' })).toBeNull();
    expect((await getOrderView(db, { userId: fx.userIds[0]!, code: h.value.code }))?.code).toBe(h.value.code);
  });
});
