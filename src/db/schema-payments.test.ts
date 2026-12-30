import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './client';
import { getRootErrorMessage } from './error';
import {
  addOns,
  invoiceCounters,
  invoices,
  orderAddOns,
  orderItems,
  orders,
  outbox,
  paymentEvents,
  payments,
  raceDayAddOns,
  raceDays,
  refunds,
  seats,
  settings,
  tickets,
  users,
} from './schema';
import { insertSampleDay, seedSchemaBase } from './schema-test-fixtures';
import { createTestDb } from './testing';

let db: Db;
let dayId: number;
let standId: number;
let seatId: number;
let orderId: number;
let orderItemId: number;
let userId: string;

beforeEach(async () => {
  db = await createTestDb();
  const base = await seedSchemaBase(db);
  standId = base.standId;
  const day = await insertSampleDay(db, base.venueId, '2027-05-30', 'tokyo-2027-05-30');
  dayId = day.id;
  const [seat] = await db
    .insert(seats)
    .values({ standId, block: 1, row: 'A', number: 1, type: 'standard' })
    .returning();
  seatId = seat!.id;
  const [user] = await db
    .insert(users)
    .values({ id: 'u-p4', name: 'Buyer', email: 'buyer@example.com', emailVerified: true })
    .returning();
  userId = user!.id;
  const [order] = await db
    .insert(orders)
    .values({
      code: 'RR23456789',
      userId,
      raceDayId: dayId,
      status: 'paid',
      currency: 'JPY',
      totalMinor: 3000,
      addOnsMinor: 0,
      taxRateBps: 1000,
      locale: 'ja',
      expiresAt: new Date('2027-01-01T00:00:00Z'),
    })
    .returning();
  orderId = order!.id;
  const [item] = await db
    .insert(orderItems)
    .values({ orderId, raceDayId: dayId, seatId, standId, priceMinor: 3000, currency: 'JPY' })
    .returning();
  orderItemId = item!.id;
});

function sampleSnapshot() {
  return {
    orderCode: 'RR23456789',
    seller: {
      name: { en: 'Royal Racing', ja: 'Royal Racing', vi: 'Royal Racing' },
      address: { en: 'Addr', ja: '住所', vi: 'Địa chỉ' },
      supportEmail: 'support@royal-racing.example',
    },
    buyer: { name: 'Buyer', email: 'buyer@example.com' },
    lines: [
      {
        kind: 'ticket' as const,
        raceName: { en: 'Derby', ja: 'ダービー', vi: 'Derby' },
        venueName: { en: 'Tokyo', ja: '東京', vi: 'Tokyo' },
        standName: { en: 'Main', ja: 'メイン', vi: 'Chính' },
        raceDate: '2027-05-30',
        seatLabels: ['A1'],
        unitMinor: 3000,
        quantity: 1,
        totalMinor: 3000,
      },
    ],
    totals: { netMinor: 2728, taxMinor: 272, taxRateBps: 1000, totalMinor: 3000, currency: 'JPY' as const },
    payment: {
      gateway: 'simulator' as const,
      methodLabel: { en: 'Card', ja: 'カード', vi: 'Thẻ' },
      transactionRef: 'ch_1',
      paidAt: '2026-12-28T00:00:00.000Z',
      status: 'paid' as const,
    },
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  };
}

describe('phase 4 schema defaults and invoice immutability', () => {
  it('seeds phase 4 settings and race_days default refund_policy', async () => {
    const rows = await db.select({ key: settings.key }).from(settings);
    expect(rows.map((r) => r.key)).toEqual(
      expect.arrayContaining([
        'hold_minutes',
        'tickets_per_day',
        'sales_close_minutes',
        'hold_extensions',
        'refund_policy',
        'tax_rate_jp_bps',
        'tax_rate_us_bps',
        'seller_info',
      ]),
    );
    const [day] = await db.select().from(raceDays).where(eq(raceDays.id, dayId));
    expect(day?.refundPolicy).toEqual({
      fullBeforeHours: 168,
      partialBeforeHours: 48,
      partialBps: 5000,
    });
  });

  it('enforces invoices immutability trigger on UPDATE', async () => {
    await db.insert(invoiceCounters).values({ year: 2026, last: 1 });
    const [inv] = await db
      .insert(invoices)
      .values({
        number: 'RR-2026-000001',
        year: 2026,
        seq: 1,
        kind: 'invoice',
        orderId,
        snapshot: sampleSnapshot(),
        totalMinor: 3000,
        currency: 'JPY',
      })
      .returning();

    let caught: unknown;
    try {
      await db
        .update(invoices)
        .set({ snapshot: { ...sampleSnapshot(), orderCode: 'TAMPERED' } })
        .where(eq(invoices.id, inv!.id));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    expect(getRootErrorMessage(caught)).toMatch(/immutable/i);
  });
});

describe('phase 4 payment and outbox constraints', () => {
  it('allows only one open payment per order and validates paid_at and card_last4', async () => {
    await db.insert(payments).values({
      orderId,
      gateway: 'simulator',
      gatewayRef: 'sim_1',
      amountMinor: 3000,
      currency: 'JPY',
      status: 'open',
    });
    await expect(
      db.insert(payments).values({
        orderId, gateway: 'stripe', gatewayRef: 'cs_1', amountMinor: 3000, currency: 'JPY', status: 'open',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(payments).values({
        orderId, gateway: 'simulator', gatewayRef: 'sim_2', amountMinor: 3000, currency: 'JPY', status: 'succeeded', paidAt: null,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(payments).values({
        orderId, gateway: 'simulator', gatewayRef: 'sim_3', amountMinor: 3000, currency: 'JPY', status: 'declined', cardLast4: '42ab',
      }),
    ).rejects.toThrow();
  });

  it('deduplicates payment_events and outbox keys and validates add_ons_minor', async () => {
    await db.insert(paymentEvents).values({ gateway: 'stripe', eventId: 'evt_1', type: 'ok' });
    await expect(
      db.insert(paymentEvents).values({ gateway: 'stripe', eventId: 'evt_1', type: 'ok' }),
    ).rejects.toThrow();
    await db.insert(outbox).values({ kind: 'expire_payment', payload: {}, dedupeKey: 'exp:1' });
    await expect(
      db.insert(outbox).values({ kind: 'expire_payment', payload: {}, dedupeKey: 'exp:1' }),
    ).rejects.toThrow();
    await expect(db.execute(sql`UPDATE orders SET add_ons_minor = 4000 WHERE id = ${orderId}`)).rejects.toThrow();
  });
});

describe('phase 4 ticket, refund, and add-on constraints', () => {
  it('allows only one active ticket per (race_day_id, seat_id)', async () => {
    const [t1] = await db
      .insert(tickets)
      .values({ code: 'T23456789ABC', orderId, orderItemId, raceDayId: dayId, seatId, holderId: userId, status: 'valid' })
      .returning();
    await expect(
      db.insert(tickets).values({ code: 'T23456789ABD', orderId, orderItemId, raceDayId: dayId, seatId, holderId: userId, status: 'valid' }),
    ).rejects.toThrow();
    await db.update(tickets).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(tickets.id, t1!.id));
    const [order2] = await db
      .insert(orders)
      .values({ code: 'RR2345679A', userId, raceDayId: dayId, status: 'paid', currency: 'JPY', totalMinor: 3000, expiresAt: new Date(Date.now() + 600_000), locale: 'en' })
      .returning();
    const [item2] = await db.insert(orderItems).values({ orderId: order2!.id, raceDayId: dayId, seatId, standId, priceMinor: 3000, currency: 'JPY' }).returning();
    await db.insert(tickets).values({ code: 'T23456789ABE', orderId: order2!.id, orderItemId: item2!.id, raceDayId: dayId, seatId, holderId: userId, status: 'valid' });
  });

  it('validates refund amounts and unique order_add_ons', async () => {
    const [p] = await db
      .insert(payments)
      .values({ orderId, gateway: 'simulator', gatewayRef: 'sim_ok', amountMinor: 3000, currency: 'JPY', status: 'succeeded', paidAt: new Date() })
      .returning();
    await db.insert(refunds).values({ paymentId: p!.id, orderId, amountMinor: 3000, reason: 'customer', key: 'ref:1' });
    await expect(
      db.insert(refunds).values({ paymentId: p!.id, orderId, amountMinor: 0, reason: 'customer', key: 'ref:2' }),
    ).rejects.toThrow();
    const [addon] = await db
      .insert(addOns)
      .values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車券', nameVi: 'Đỗ xe' })
      .returning();
    const [rdao] = await db
      .insert(raceDayAddOns)
      .values({ raceDayId: dayId, addOnId: addon!.id, priceMinor: 1000, currency: 'JPY', capacity: 10 })
      .returning();
    await db.insert(orderAddOns).values({ orderId, raceDayAddOnId: rdao!.id, quantity: 1, unitMinor: 1000, currency: 'JPY' });
    await expect(
      db.insert(orderAddOns).values({ orderId, raceDayAddOnId: rdao!.id, quantity: 2, unitMinor: 1000, currency: 'JPY' }),
    ).rejects.toThrow();
  });
});

describe('phase 5 refund timestamp and content migration constraints', () => {
  it('rejects new succeeded refunds without succeeded_at and accepts with succeeded_at', async () => {
    const [p] = await db
      .insert(payments)
      .values({ orderId, gateway: 'simulator', gatewayRef: 'sim_ts_chk', amountMinor: 3000, currency: 'JPY', status: 'succeeded', paidAt: new Date() })
      .returning();

    await expect(
      db.execute(sql`
        INSERT INTO refunds (payment_id, order_id, amount_minor, reason, key, status, succeeded_at)
        VALUES (${p!.id}, ${orderId}, 1000, 'admin', 'ref:ts_bad', 'succeeded', NULL)
      `),
    ).rejects.toThrow();

    await db.execute(sql`
      INSERT INTO refunds (payment_id, order_id, amount_minor, reason, key, status, succeeded_at)
      VALUES (${p!.id}, ${orderId}, 1000, 'admin', 'ref:ts_ok', 'succeeded', now())
    `);

    const [queued] = await db
      .insert(refunds)
      .values({ paymentId: p!.id, orderId, amountMinor: 500, reason: 'admin', key: 'ref:ts_q', status: 'queued' })
      .returning();
    await expect(
      db.execute(sql`UPDATE refunds SET status = 'succeeded', succeeded_at = NULL WHERE id = ${queued!.id}`),
    ).rejects.toThrow();
  });

  it('enforces version >= 1 on venues, venue_events, horses, jockeys and import_previews constraints', async () => {
    await expect(db.execute(sql`UPDATE venues SET version = 0`)).rejects.toThrow();
    const cols = (await db.execute(sql`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('venues', 'venue_events', 'horses', 'jockeys', 'refunds', 'import_previews')
        AND column_name IN ('version', 'edited_by_admin_at', 'succeeded_at', 'last_failed_at', 'token', 'content_hash', 'db_state_hash')
    `)) as unknown as { rows: Array<{ table_name: string; column_name: string }> };
    const names = cols.rows.map((r) => `${r.table_name}.${r.column_name}`);
    expect(names).toEqual(
      expect.arrayContaining([
        'refunds.succeeded_at',
        'refunds.last_failed_at',
        'venues.version',
        'venues.edited_by_admin_at',
        'venue_events.version',
        'venue_events.edited_by_admin_at',
        'horses.version',
        'horses.edited_by_admin_at',
        'jockeys.version',
        'jockeys.edited_by_admin_at',
        'import_previews.token',
        'import_previews.content_hash',
        'import_previews.db_state_hash',
      ]),
    );
  });
});
