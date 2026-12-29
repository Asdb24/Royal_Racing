import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, payments, refunds, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { listDeadJobsPage, OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { listFailedRefundsPage, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { getAdminRecoveryData } from './recovery';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;
let customer: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 2);
  await db
    .insert(users)
    .values({ id: 'u-admin-recpg', name: 'Rec Admin', email: 'recpg@example.com', emailVerified: true, role: 'admin', locale: 'en' })
    .onConflictDoNothing();
  admin = { id: 'u-admin-recpg', name: 'Rec Admin', email: 'recpg@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  customer = { id: fx.userIds[0]!, name: 'Buyer', email: 'buyer@example.com', emailVerified: true, role: 'customer', locale: 'en' };
});

afterAll(async () => {
  await pgDb.drop();
});

describe('recovery DB pagination', () => {
  it('paginates failed refunds and dead jobs in PostgreSQL and rejects non-admin callers', async () => {
    const held = await holdAndCreatePayment(db, fx, { userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: 'rec_pg_1' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'ev_rec_pg_1', gatewayRef: 'rec_pg_1', amountMinor: held.order.totalMinor }));
    const [pay] = await db.select().from(payments).where(eq(payments.orderId, held.order.orderId));

    const refundRows = Array.from({ length: 25 }, (_, i) => ({
      paymentId: pay!.id,
      orderId: held.order.orderId,
      amountMinor: 100,
      reason: 'admin' as const,
      note: `Failure ${i + 1}`,
      key: `rec_pg_ref_${i + 1}`,
      status: 'failed' as const,
      attempt: 1,
      failureConfirmed: true,
      lastFailedAt: new Date(Date.now() - (25 - i) * 60_000),
    }));
    await db.insert(refunds).values(refundRows);

    const jobRows = Array.from({ length: 23 }, (_, i) => ({
      kind: 'order_paid_mail' as const,
      payload: { orderId: held.order.orderId, idx: i + 1 },
      dedupeKey: `rec_pg_job_${i + 1}`,
      attempts: OUTBOX_MAX_ATTEMPTS,
      lastError: `SMTP ECONNREFUSED #${i + 1}`,
    }));
    await db.insert(outbox).values(jobRows);

    expect(await getAdminRecoveryData(db, customer)).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await getAdminRecoveryData(db, null)).toEqual({ ok: false, error: 'UNAUTHENTICATED' });

    const rPage1 = await listFailedRefundsPage(db, { page: 1, pageSize: 10 });
    expect(rPage1.total).toBe(25);
    expect(rPage1.pages).toBe(3);
    expect(rPage1.page).toBe(1);
    expect(rPage1.items).toHaveLength(10);

    const rPage3 = await listFailedRefundsPage(db, { page: 99, pageSize: 10 });
    expect(rPage3.page).toBe(3);
    expect(rPage3.items).toHaveLength(5);

    const jPage1 = await listDeadJobsPage(db, { page: 1, pageSize: 20 });
    expect(jPage1.total).toBe(23);
    expect(jPage1.pages).toBe(2);
    expect(jPage1.items).toHaveLength(20);

    const data = await getAdminRecoveryData(db, admin, { refundPage: 2, jobPage: 2, pageSize: 10 });
    expect(data.ok).toBe(true);
    if (!data.ok) return;
    expect(data.value.failedRefunds).toHaveLength(10);
    expect(data.value.failedRefundsPage).toEqual({ page: 2, pages: 3, total: 25 });
    expect(data.value.deadJobs).toHaveLength(10);
    expect(data.value.deadJobsPage).toEqual({ page: 2, pages: 3, total: 23 });
  });
});
