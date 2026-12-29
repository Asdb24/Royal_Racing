import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { addOns, orders, payments, raceDayAddOns, raceDays, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats, releaseOrder } from '@/modules/booking';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { cancelTicket } from '@/modules/tickets';
import { startCheckout } from './checkout';
import { cancelRaceDay } from './refunds';
import { settlePayment } from './settle';
import { expireOrderInDb, makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

const SEED = Number(process.env.CHAOS_SEED ?? 20261228);
const sim = createSimulatorGateway({ secret: 'chaos-sim-secret-0123456789abcdef', siteUrl: 'http://localhost:3000' });
const makeRng = (seed: number) => {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; };
};

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let addOnId: number;

beforeAll(async () => { pgDb = await createPgTestDb(); db = pgDb.db; });
beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 60);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 14 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
  const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車券', nameVi: 'Đỗ xe' }).returning();
  const [rdao] = await db.insert(raceDayAddOns).values({ raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 1500, currency: 'JPY', capacity: 12 }).returning();
  addOnId = rdao!.id;
});
afterAll(async () => { await pgDb.drop(); });

async function assertAllSqlInvariants(database: Db) {
  const dup = Number((await queryRows<{ c: number }>(database, sql`SELECT count(*)::int AS c FROM (SELECT race_day_id, seat_id FROM tickets WHERE status <> 'cancelled' GROUP BY race_day_id, seat_id HAVING count(*) > 1) d`))[0]!.c);
  expect(dup, 'at most 1 active ticket per seat').toBe(0);
  const over = Number((await queryRows<{ c: number }>(database, sql`SELECT count(*)::int AS c FROM orders o WHERE COALESCE((SELECT sum(r.amount_minor) FROM refunds r WHERE r.order_id = o.id), 0) > COALESCE((SELECT sum(p.amount_minor) FROM payments p WHERE p.order_id = o.id AND p.status = 'succeeded'), 0)`))[0]!.c);
  expect(over, 'no order refunded more than collected').toBe(0);
  const money = (await queryRows<{ net: string; active_val: string }>(database, sql`
    SELECT
      (COALESCE((SELECT sum(amount_minor) FROM payments WHERE status = 'succeeded'), 0) - COALESCE((SELECT sum(amount_minor) FROM refunds), 0))::text AS net,
      (COALESCE((SELECT sum(oi.price_minor) FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id WHERE t.status <> 'cancelled'), 0)
       + COALESCE((SELECT sum(oa.unit_minor * oa.quantity) FROM order_add_ons oa JOIN orders o ON o.id = oa.order_id WHERE oa.cancelled_at IS NULL AND o.status IN ('paid', 'partially_refunded')), 0))::text AS active_val
  `))[0]!;
  expect(money.net, 'collected - refunded === active tickets + active add-ons').toBe(money.active_val);
  for (const row of await queryRows<{ cnt: number; min_s: number; max_s: number }>(database, sql`SELECT year, count(*)::int AS cnt, min(seq)::int AS min_s, max(seq)::int AS max_s FROM invoices GROUP BY year`)) {
    expect(Number(row.min_s)).toBe(1);
    expect(Number(row.max_s)).toBe(Number(row.cnt));
  }
  const tvi = Number((await queryRows<{ c: number }>(database, sql`SELECT count(*)::int AS c FROM orders o WHERE EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id) <> EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.kind = 'invoice')`))[0]!.c);
  expect(tvi, 'tickets exist iff sales invoice exists').toBe(0);
  const sold = Number((await queryRows<{ c: number }>(database, sql`SELECT count(*)::int AS c FROM (SELECT race_day_id, seat_id FROM seat_claims WHERE state = 'sold' EXCEPT SELECT race_day_id, seat_id FROM tickets WHERE status <> 'cancelled' UNION ALL SELECT race_day_id, seat_id FROM tickets WHERE status <> 'cancelled' EXCEPT SELECT race_day_id, seat_id FROM seat_claims WHERE state = 'sold') m`))[0]!.c);
  expect(sold, 'seat sold iff active ticket exists').toBe(0);
}

type Tracked = { userId: string; orderId: number; ref: string; amount: number; eventId: string };

async function runChaosAction(rng: () => number, poolSeats: number[], tracked: Tracked[], nextEvent: () => string, step: number) {
  const uid = fx.userIds[Math.floor(rng() * 60)]!;
  const roll = rng();
  if (roll < 0.35) {
    const seatIds = [...new Set(Array.from({ length: 1 + Math.floor(rng() * 2) }, () => poolSeats[Math.floor(rng() * 40)]!))];
    const h = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds, locale: 'en' });
    if (!h.ok) return;
    const co = await startCheckout(db, { simulator: sim }, {
      userId: uid, orderCode: h.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `http://localhost:3000/orders/${h.value.code}`, addOns: rng() < 0.3 ? [{ raceDayAddOnId: addOnId, quantity: 1 }] : [],
    });
    if (!co.ok) return;
    const [p] = await db.select().from(payments).where(eq(payments.orderId, h.value.orderId));
    if (p) tracked.push({ userId: uid, orderId: h.value.orderId, ref: p.gatewayRef, amount: p.amountMinor, eventId: nextEvent() });
    return;
  }
  if (roll < 0.45 && tracked.length > 0) {
    const pick = tracked[Math.floor(rng() * tracked.length)]!;
    await releaseOrder(db, { userId: pick.userId, orderId: pick.orderId });
    return;
  }
  if (roll < 0.72 && tracked.length > 0) {
    const pick = tracked[Math.floor(rng() * tracked.length)]!;
    const sub = rng();
    if (sub < 0.45) await settlePayment(db, makeSucceededEvent({ eventId: nextEvent(), gatewayRef: pick.ref, amountMinor: pick.amount }));
    else if (sub < 0.65) await settlePayment(db, makeSucceededEvent({ eventId: pick.eventId, gatewayRef: pick.ref, amountMinor: pick.amount }));
    else if (sub < 0.85) {
      await expireOrderInDb(db, pick.orderId);
      await settlePayment(db, makeSucceededEvent({ eventId: nextEvent(), gatewayRef: pick.ref, amountMinor: pick.amount }));
    } else await settlePayment(db, { gateway: 'simulator', eventId: nextEvent(), gatewayRef: pick.ref, type: 'declined' });
    return;
  }
  if (roll < 0.94) {
    const valid = await db.select({ code: tickets.code, orderId: tickets.orderId }).from(tickets).where(eq(tickets.status, 'valid'));
    if (valid.length === 0) return;
    const t = valid[Math.floor(rng() * valid.length)]!;
    const [ord] = await db.select({ userId: orders.userId }).from(orders).where(eq(orders.id, t.orderId));
    if (!ord?.userId) return;
    const [q] = await queryRows<{ expected: number }>(db, sql`
      SELECT (oi.price_minor + CASE WHEN (SELECT count(*) FROM tickets t2 WHERE t2.order_id = t.order_id AND t2.status <> 'cancelled') = 1
        THEN COALESCE((SELECT sum(oa.unit_minor * oa.quantity)::int FROM order_add_ons oa WHERE oa.order_id = t.order_id AND oa.cancelled_at IS NULL), 0)
        ELSE 0 END)::int AS expected
      FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id WHERE t.code = ${t.code}
    `);
    if (q) await cancelTicket(db, { userId: ord.userId, ticketCode: t.code, expectedAmountMinor: Number(q.expected) });
    return;
  }
  if (step > 120) {
    const admin = await seedAdminActor(db, 'chaos-admin');
    await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'Chaos cancel' });
  }
}

describe('chaos stress invariants', () => {
  it(`60 users, 40 seats, seeded random actions (seed=${SEED}) preserve all 6 SQL invariants`, async () => {
    const rng = makeRng(SEED);
    const poolSeats = fx.finishSeats.slice(0, 40);
    const tracked: Tracked[] = [];
    let eventSeq = 0;
    const nextEvent = () => `ch_${++eventSeq}`;
    for (let b = 0; b < 40; b++) {
      await Promise.all(Array.from({ length: 5 }, (_, k) => runChaosAction(rng, poolSeats, tracked, nextEvent, b * 5 + k)));
    }
    await assertAllSqlInvariants(db);
  }, 60_000);
});
