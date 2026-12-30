import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import {
  auditLogs,
  checkIns,
  orderItems,
  orders,
  outbox,
  payments,
  raceDays,
  raceDayStands,
  refunds,
  seatClaims,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';

const state: { db: Db | null; viewer: Viewer | null } = { db: null, viewer: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: vi.fn() }));
vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return {
    ...actual,
    db: () => {
      if (!state.db) throw new Error('Test db not initialized');
      return state.db;
    },
  };
});
vi.mock('@/modules/identity', async () => {
  const actual = await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity');
  return { ...actual, getViewer: async () => state.viewer };
});

import { checkInTicketAction } from '@/app/[locale]/gate/_actions/check-in-actions';
import { cancelRaceDayAction } from './cancel-race-day-action';
import { toggleRaceDayGateAction } from './race-day-gate-action';
import { retryDeadJobAction, retryFailedRefundAction } from './recovery-actions';
import { refundOrderAction } from './refund-order-action';
import { INITIAL_ADMIN_ACTION_STATE } from './types';

let pgDb: PgTestDb;
let db: Db;
let raceDayId = 0;
let closedGateDayId = 0;
let orderId = 0;
let failedRefundId = 0;
let deadJobId = 0;
let ticketCode = '';

function makeForm(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

const initialGateState = {
  status: 'idle' as const,
  outcome: null,
  authError: null,
  stats: null,
  nextScanId: 'scan-0',
  lastSubmittedCode: '',
  lastScanId: '',
  seq: 0,
};

async function snapshotAll() {
  const [dayRows, orderRows, refundRows, outboxRows, ticketRows, auditRows, checkInRows] =
    await Promise.all([
      db.select({ id: raceDays.id, status: raceDays.status, gateOpen: raceDays.gateOpen }).from(raceDays).orderBy(raceDays.id),
      db.select({ id: orders.id, status: orders.status }).from(orders).orderBy(orders.id),
      db.select({ id: refunds.id, status: refunds.status, attempt: refunds.attempt }).from(refunds).orderBy(refunds.id),
      db.select({ id: outbox.id, attempts: outbox.attempts, doneAt: outbox.doneAt }).from(outbox).orderBy(outbox.id),
      db.select({ id: tickets.id, status: tickets.status }).from(tickets).orderBy(tickets.id),
      db.select().from(auditLogs).orderBy(auditLogs.id),
      db.select().from(checkIns).orderBy(checkIns.id),
    ]);
  return { dayRows, orderRows, refundRows, outboxRows, ticketRows, auditRows, checkInRows };
}

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://royal:royal@127.0.0.1:5434/rr_ops';
  process.env.SITE_URL = 'http://127.0.0.1:3190';
  process.env.AUTH_SECRET = 'ops-attack-auth-secret-at-least-32-chars-long-01';
  process.env.TICKET_SECRET = 'ops-attack-ticket-secret-at-least-32-chars-long-02';
  process.env.PAYMENT_SIMULATOR_SECRET = 'ops-attack-sim-secret-at-least-32-chars-long-03';
  process.env.JOBS_SECRET = 'ops-attack-jobs-secret-at-least-32-chars-long-04';
  process.env.SMTP_URL = 'smtp://127.0.0.1:1025';
  process.env.MAIL_FROM = 'Royal Racing <noreply@royal-racing.example>';
  pgDb = await createPgTestDb();
  db = pgDb.db;
  state.db = db;
});

afterAll(async () => {
  await pgDb.drop();
});

async function seedFixture() {
  await db.execute(sql`TRUNCATE TABLE check_ins, tickets, order_add_ons, order_items, seat_claims, refunds, payments, invoices, outbox, orders, race_day_stands, seats, stands, race_days, venues RESTART IDENTITY CASCADE`);
  await db.insert(users).values({ id: 'u-anchor', name: 'Anchor Admin', email: 'anchor@example.com', emailVerified: true, role: 'admin', locale: 'en' }).onConflictDoUpdate({ target: users.id, set: { role: 'admin' } });
  await db.execute(sql`DELETE FROM users WHERE id <> 'u-anchor'`);
  await db.insert(users).values([
    { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-gate', name: 'Gate Staff', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' },
    { id: 'u-demoted-adm', name: 'Former Admin', email: 'dem-adm@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-demoted-gate', name: 'Former Gate', email: 'dem-gate@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]);

  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-ops-attack', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' }).returning();
  const [dayOpen] = await db.insert(raceDays).values({
    slug: 'tokyo-open-attack', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 86_400_000 * 30), status: 'on_sale', dateStatus: 'confirmed', gateOpen: true,
  }).returning();
  const [dayClosed] = await db.insert(raceDays).values({
    slug: 'tokyo-closed-gate-attack', venueId: venue!.id, onDate: '2027-06-06',
    firstRaceAt: new Date(Date.now() + 86_400_000 * 37), status: 'on_sale', dateStatus: 'confirmed', gateOpen: false,
  }).returning();
  await db.insert(raceDayStands).values({ raceDayId: dayOpen!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 4000, currency: 'JPY' });

  const [ord] = await db.insert(orders).values({
    code: 'RR23456789', userId: 'u-cust', raceDayId: dayOpen!.id, status: 'paid',
    currency: 'JPY', totalMinor: 4000, locale: 'en', expiresAt: new Date(Date.now() + 600_000),
  }).returning();
  const [oi] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId: dayOpen!.id, seatId: seat!.id, standId: stand!.id, priceMinor: 4000, currency: 'JPY',
  }).returning();
  await db.insert(seatClaims).values({ raceDayId: dayOpen!.id, seatId: seat!.id, userId: 'u-cust', orderId: ord!.id, state: 'sold', expiresAt: null });
  const [pay] = await db.insert(payments).values({
    orderId: ord!.id, gateway: 'simulator', gatewayRef: 'sim-atk-1', amountMinor: 4000, currency: 'JPY', status: 'succeeded', paidAt: new Date(),
  }).returning();
  const [tkt] = await db.insert(tickets).values({
    code: 'T23456789ABC', orderId: ord!.id, orderItemId: oi!.id, raceDayId: dayOpen!.id, seatId: seat!.id, holderId: 'u-cust', status: 'valid',
  }).returning();
  const [ref] = await db.insert(refunds).values({
    paymentId: pay!.id, orderId: ord!.id, amountMinor: 1000, reason: 'customer', key: 'atk-failed-ref', status: 'failed', attempt: 1,
  }).returning();
  const [job] = await db.insert(outbox).values({
    kind: 'order_paid_mail', payload: { orderId: ord!.id }, dedupeKey: 'atk-dead-job', attempts: 8, lastError: 'SMTP down',
  }).returning();

  raceDayId = dayOpen!.id;
  closedGateDayId = dayClosed!.id;
  orderId = ord!.id;
  failedRefundId = ref!.id;
  deadJobId = job!.id;
  ticketCode = tkt!.code;
}

beforeEach(async () => {
  await seedFixture();
});

const adminAttackers: Array<{ label: string; viewer: Viewer | null }> = [
  { label: 'unauthenticated caller', viewer: null },
  { label: 'customer account', viewer: { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' } },
  { label: 'gate staff account', viewer: { id: 'u-gate', name: 'Gate Staff', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' } },
  { label: 'demoted admin with stale admin session', viewer: { id: 'u-demoted-adm', name: 'Former Admin', email: 'dem-adm@example.com', emailVerified: true, role: 'admin', locale: 'en' } },
];

describe('ops Server Action authorization attack matrix', () => {
  it.each(adminAttackers)('blocks all admin ops actions and writes nothing for $label', async ({ viewer }) => {
    state.viewer = viewer;
    const before = await snapshotAll();

    const r1 = await refundOrderAction(INITIAL_ADMIN_ACTION_STATE, makeForm({
      locale: 'en', orderId: String(orderId), orderCode: 'RR23456789', currency: 'JPY', expectedAmountMinor: '4000', note: 'unauthorized refund',
    }));
    expect(r1.status).toBe('error');

    const r2 = await cancelRaceDayAction(INITIAL_ADMIN_ACTION_STATE, makeForm({
      locale: 'en', raceDayId: String(raceDayId), slug: 'tokyo-open-attack', confirmVenueName: 'Tokyo Racecourse', note: 'unauthorized cancel',
    }));
    expect(r2.status).toBe('error');

    const r3 = await retryFailedRefundAction(INITIAL_ADMIN_ACTION_STATE, makeForm({
      locale: 'en', refundId: String(failedRefundId),
    }));
    expect(r3.status).toBe('error');

    const r4 = await retryDeadJobAction(INITIAL_ADMIN_ACTION_STATE, makeForm({
      locale: 'en', jobId: String(deadJobId),
    }));
    expect(r4.status).toBe('error');

    const r5 = await toggleRaceDayGateAction(INITIAL_ADMIN_ACTION_STATE, makeForm({
      locale: 'en', raceDayId: String(closedGateDayId), slug: 'tokyo-closed-gate-attack', gateOpen: 'true',
    }));
    expect(r5.status).toBe('error');

    expect(await snapshotAll()).toEqual(before);
  });

  const gateAttackers: Array<{ label: string; viewer: Viewer | null }> = [
    { label: 'unauthenticated caller', viewer: null },
    { label: 'customer account', viewer: { id: 'u-cust', name: 'Customer', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' } },
    { label: 'demoted gate staff with stale gate session', viewer: { id: 'u-demoted-gate', name: 'Former Gate', email: 'dem-gate@example.com', emailVerified: true, role: 'gate', locale: 'en' } },
    { label: 'demoted admin with stale admin session', viewer: { id: 'u-demoted-adm', name: 'Former Admin', email: 'dem-adm@example.com', emailVerified: true, role: 'admin', locale: 'en' } },
  ];

  it.each(gateAttackers)('blocks checkInTicketAction and writes nothing for $label', async ({ viewer }) => {
    state.viewer = viewer;
    const before = await snapshotAll();

    const res = await checkInTicketAction(initialGateState, makeForm({
      raceDayId: String(raceDayId), slug: 'tokyo-open-attack', gate: 'Main Gate', code: ticketCode, scanId: 'atk-scan-1',
    }));
    expect(res.status).toBe('error');
    expect(res.outcome).toBeNull();
    expect(['UNAUTHENTICATED', 'FORBIDDEN']).toContain(res.authError);
    expect(await snapshotAll()).toEqual(before);
  });

  it('rejects gate staff checking in on a race day whose gate is closed', async () => {
    state.viewer = { id: 'u-gate', name: 'Gate Staff', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en' };
    const before = await snapshotAll();

    const res = await checkInTicketAction(initialGateState, makeForm({
      raceDayId: String(closedGateDayId), slug: 'tokyo-closed-gate-attack', gate: 'Main Gate', code: ticketCode, scanId: 'atk-scan-closed',
    }));
    expect(res.status).toBe('error');
    expect(res.authError).toBe('GATE_NOT_OPEN');
    expect(await snapshotAll()).toEqual(before);

    const [tRow] = await db.select({ status: tickets.status }).from(tickets).where(eq(tickets.code, ticketCode));
    expect(tRow?.status).toBe('valid');
  });
});

describe('cancelRaceDayAction incomplete warning path', () => {
  it('returns warning status and logs cancel_incomplete on real refund invariant failure without hooks', async () => {
    const maxRows = await queryRows<{ max_id: number }>(
      db,
      sql`SELECT COALESCE(max(id), 0)::int AS max_id FROM audit_logs`,
    );
    const minAuditId = Number(maxRows[0]?.max_id ?? 0);

    // Turning the seeded partial refund into succeeded triggers 1000 + 4000 > 4000 inside refundRemainingOrderTx.
    await db.update(refunds).set({ status: 'succeeded', succeededAt: new Date() }).where(eq(refunds.id, failedRefundId));
    state.viewer = {
      id: 'u-anchor',
      name: 'Anchor Admin',
      email: 'anchor@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    };

    const res = await cancelRaceDayAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({
        locale: 'en',
        raceDayId: String(raceDayId),
        slug: 'tokyo-open-attack',
        confirmVenueName: 'Tokyo Racecourse',
        note: 'Real refund failure test',
      }),
    );

    expect(res.status).toBe('warning');
    expect(res.message).toBe('cancelIncomplete');
    expect(res.values?.confirmVenueName).toBe('Tokyo Racecourse');

    const logs = await db
      .select()
      .from(auditLogs)
      .where(sql`${auditLogs.id} > ${minAuditId} AND ${auditLogs.entity} = 'race_day' AND ${auditLogs.entityId} = ${String(raceDayId)}`);
    expect(logs.filter((l) => l.action === 'race_day.cancel_complete')).toHaveLength(0);
    const incomplete = logs.find((l) => l.action === 'race_day.cancel_incomplete');
    expect(incomplete?.after).toMatchObject({ remainingPaidOrders: 1, remainingPendingOrders: 0 });
  });
});
