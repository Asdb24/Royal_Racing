import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoiceCounters, invoices, raceDayStands, raceSeries, settings } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { race, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { allocateInvoiceNumber, issueInvoice } from '@/modules/invoicing';
import { settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => { pgDb = await createPgTestDb(); db = pgDb.db; });
beforeEach(async () => { await resetPhase4State(db); fx = await seedBookingFixture(db, 60); });
afterAll(async () => { await pgDb.drop(); });

describe('invoice numbering concurrency', () => {
  it('50 đơn trả tiền cùng lúc: số hoá đơn liên tục 1 đến 50', async () => {
    const heldList: Array<Awaited<ReturnType<typeof holdAndCreatePayment>>> = [];
    for (let i = 0; i < 50; i++) {
      heldList.push(await holdAndCreatePayment(db, fx, { userIndex: i, seatIds: [fx.finishSeats[i]!], gatewayRef: `num_${i}` }));
    }
    const outcomes = await race(pgDb.pool, 50, (cdb, i) =>
      settlePayment(cdb, makeSucceededEvent({
        eventId: `num_evt_${i}`, gatewayRef: heldList[i]!.payment.gatewayRef,
        amountMinor: heldList[i]!.order.totalMinor, paidAt: new Date('2026-12-28T12:00:00.000Z'),
      })),
    );
    expect(outcomes.every((o) => o === 'PAID')).toBe(true);
    const invRows = await db.select({ seq: invoices.seq }).from(invoices);
    expect(invRows).toHaveLength(50);
    expect(invRows.map((r) => r.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, idx) => idx + 1));
  });

  it('giao dịch hỏng sau khi lấy số: số đó được dùng lại', async () => {
    await expect(db.transaction(async (tx) => {
      const alloc = await allocateInvoiceNumber(tx as unknown as Db, new Date('2026-06-01T00:00:00Z'));
      expect(alloc.seq).toBe(1);
      throw new Error('tx abort after allocate');
    })).rejects.toThrow('tx abort');
    expect((await db.select().from(invoiceCounters).where(eq(invoiceCounters.year, 2026)))[0]).toBeUndefined();
    const reused = await db.transaction((tx) => allocateInvoiceNumber(tx as unknown as Db, new Date('2026-06-01T00:00:00Z')));
    expect(reused).toEqual({ number: 'RR-2026-000001', year: 2026, seq: 1 });
  });
});

describe('invoice year rollover and snapshot immutability', () => {
  it('31/12 23:59:59 UTC và 1/1 00:00:00 UTC thuộc hai dãy số', async () => {
    const a = await db.transaction((tx) => allocateInvoiceNumber(tx as unknown as Db, new Date('2026-12-31T23:59:59.000Z')));
    const b = await db.transaction((tx) => allocateInvoiceNumber(tx as unknown as Db, new Date('2027-01-01T00:00:00.000Z')));
    expect(a.number).toBe('RR-2026-000001');
    expect(b.number).toBe('RR-2027-000001');
  });

  it('đổi tên giải, giá, thuế suất sau khi mua: bản chụp không đổi', async () => {
    const [series] = await db.insert(raceSeries).values({ slug: 'tokyo-yushun', nameEn: 'Tokyo Yushun', nameJa: '東京優駿' }).returning();
    const { order, payment } = await holdAndCreatePayment(db, fx, { seatIds: [fx.finishSeats[0]!], gatewayRef: 'snap_1' });
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'snap_evt', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');
    const [before] = await db.select().from(invoices);
    const beforeJson = JSON.stringify(before!.snapshot);
    await db.update(raceSeries).set({ nameEn: 'Renamed Derby' }).where(eq(raceSeries.id, series!.id));
    await db.update(raceDayStands).set({ priceMinor: 99999 }).where(eq(raceDayStands.raceDayId, fx.raceDayId));
    await db.update(settings).set({ value: 2500 }).where(eq(settings.key, 'tax_rate_jp_bps'));
    const [after] = await db.select().from(invoices).where(eq(invoices.id, before!.id));
    expect(JSON.stringify(after!.snapshot)).toBe(beforeJson);
    expect((await db.transaction((tx) => issueInvoice(tx as unknown as Db, order.orderId))).id).toBe(before!.id);
  });
});
