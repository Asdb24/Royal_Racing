import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { payments, raceDays, seats, stands, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { SIMULATOR_SIGNATURE_HEADER, createSimulatorGateway, signSimulatorWebhook } from '@/modules/payments';
import { handleWebhookRequest } from './shared';

const SECRET = 'webhook-route-secret-0123456789abc';
const gw = createSimulatorGateway({ secret: SECRET, siteUrl: 'http://localhost:3000' });
let pgDb: PgTestDb;
let db: Db;
let raceDayId: number;
let seatId: number;

async function countRows(table: string): Promise<number> {
  return Number((await queryRows<{ c: number }>(db, sql.raw(`SELECT count(*)::int AS c FROM "${table}"`)))[0]!.c);
}

async function seedWorld() {
  await db.execute(sql`
    TRUNCATE TABLE tickets, refunds, invoices, invoice_counters, outbox, payment_events, payments,
      seat_claims, order_items, orders, race_day_stands, race_days, seats, stands, venues, users
    RESTART IDENTITY CASCADE
  `);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 30000, 'JPY')`);
  await db.insert(users).values({ id: 'u-wh', name: 'Buyer', email: 'buyer@example.com', emailVerified: true });
  raceDayId = day!.id;
  seatId = seat!.id;
}

async function seedOrderAndPayment(gatewayRef: string) {
  const held = await holdSeats(db, { userId: 'u-wh', raceDayId, seatIds: [seatId], locale: 'en' });
  if (!held.ok) throw new Error('hold failed');
  const [payment] = await db.insert(payments).values({
    orderId: held.value.orderId, gateway: 'simulator', gatewayRef,
    amountMinor: held.value.totalMinor, currency: held.value.currency, status: 'open',
  }).returning();
  return { order: held.value, payment: payment! };
}

beforeAll(async () => { pgDb = await createPgTestDb(); db = pgDb.db; });
beforeEach(async () => { await seedWorld(); });
afterAll(async () => { await pgDb.drop(); });

describe('webhook HTTP rejection and ignore behavior', () => {
  it('webhook sai/thiếu chữ ký: 400, không ghi gì', async () => {
    const body = JSON.stringify({ id: 'evt_bad', type: 'payment.succeeded', gatewayRef: 'x', amountMinor: 100, currency: 'JPY', chargeRef: 'c', paidAt: new Date().toISOString() });
    const badRes = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', { method: 'POST', headers: { [SIMULATOR_SIGNATURE_HEADER]: 't=1,v1=deadbeef' }, body }), { db, gateway: gw });
    expect(badRes.status).toBe(400);
    expect(await countRows('payment_events')).toBe(0);
    const missingRes = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', { method: 'POST', body }), { db, gateway: gw });
    expect(missingRes.status).toBe(400);
    expect(await countRows('payment_events')).toBe(0);
  });

  it('sự kiện lạ: 200, bỏ qua', async () => {
    const body = JSON.stringify({ id: 'evt_unknown', type: 'ping' });
    const res = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', { method: 'POST', headers: { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(body, SECRET) }, body }), { db, gateway: gw });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: true });
    expect(await countRows('payment_events')).toBe(0);
  });
});

describe('webhook HTTP settlement and DB outage', () => {
  it('database hỏng khi nhận webhook: 500 để cổng gửi lại', async () => {
    const { order, payment } = await seedOrderAndPayment('sim_db_err');
    const body = JSON.stringify({ id: 'evt_db_err', type: 'payment.succeeded', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor, currency: order.currency, chargeRef: 'ch_err', paidAt: new Date().toISOString() });
    const brokenDb = { transaction: async () => { throw new Error('database connection lost'); } } as unknown as Db;
    const res = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', { method: 'POST', headers: { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(body, SECRET) }, body }), { db: brokenDb, gateway: gw });
    expect(res.status).toBe(500);
  });

  it('valid webhook settles payment and schedules outbox', async () => {
    const { order, payment } = await seedOrderAndPayment('sim_wh_ok');
    const body = JSON.stringify({ id: 'evt_wh_ok', type: 'payment.succeeded', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor, currency: order.currency, chargeRef: 'ch_wh_ok', paidAt: new Date().toISOString() });
    let scheduled = false;
    const res = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', { method: 'POST', headers: { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(body, SECRET) }, body }), { db, gateway: gw, scheduleOutbox: () => { scheduled = true; } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, outcome: 'PAID' });
    expect(scheduled).toBe(true);
    expect(await countRows('tickets')).toBe(1);
  });

  it('returns 503 on UNKNOWN_PAYMENT/UNKNOWN refund and 413 on oversized webhook body', async () => {
    const body = JSON.stringify({ id: 'evt_missing', type: 'payment.succeeded', gatewayRef: 'missing_ref', amountMinor: 3000, currency: 'JPY', chargeRef: 'c', paidAt: new Date().toISOString() });
    const res503 = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', {
      method: 'POST', headers: { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(body, SECRET) }, body,
    }), { db, gateway: gw });
    expect(res503.status).toBe(503);

    const refundBody = JSON.stringify({ id: 'evt_ref_missing', type: 'refund.succeeded', gatewayRef: 'missing_re' });
    const resRef503 = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', {
      method: 'POST', headers: { [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(refundBody, SECRET) }, body: refundBody,
    }), { db, gateway: gw });
    expect(resRef503.status).toBe(503);

    const bigBody = 'a'.repeat(1_048_577);
    const res413 = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', { method: 'POST', body: bigBody }), { db, gateway: gw });
    expect(res413.status).toBe(413);

    const spoofedRes413 = await handleWebhookRequest(new Request('http://localhost/api/webhooks/simulator', {
      method: 'POST', headers: { 'content-length': '10' }, body: bigBody,
    }), { db, gateway: gw });
    expect(spoofedRes413.status).toBe(413);
  });
});
