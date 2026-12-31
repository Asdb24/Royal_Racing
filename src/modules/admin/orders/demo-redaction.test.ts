import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  checkIns,
  orderItems,
  orders,
  payments,
  raceDays,
  refunds,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { REDACTED_EMAIL, REDACTED_VALUE } from '@/modules/demo';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import type { Viewer } from '@/modules/identity';

enableDemoModeForTest();
import { maskTicketCode } from '@/modules/tickets';
import { listAudit, recordAudit } from '../audit';
import { getAdminOverview } from '../overview';
import { getAdminOrderDetail } from './detail';
import { listAdminOrders } from './list';

let db: Db;
let realAdmin: Viewer;
let demoAdmin: Viewer;
let realOrderCode: string;
let demoOrderCode: string;
const REAL_TICKET_CODE = 'T23456789ABC';
const DEMO_TICKET_CODE = 'T98765432XYZ';

async function seedWorld() {
  const demoExpiresAt = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'u-real-admin', name: 'Real Admin Secret', email: 'real-admin@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-demo-admin', name: 'Demo Admin', email: 'demo-admin@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt },
    { id: 'u-real-buyer', name: 'Alice Realbuyer', email: 'alice-real@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-real-holder', name: 'Bob Realholder', email: 'bob-real@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u-real-staff', name: 'Carol Realstaff', email: 'carol-staff@example.com', emailVerified: true, role: 'gate', locale: 'en' },
    { id: 'u-demo-buyer', name: 'Demo Buyer', email: 'demo-buyer@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt },
  ]);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-redact', nameEn: 'Tokyo Racecourse', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-redact-day', venueId: venue!.id, onDate: '2027-06-10',
    firstRaceAt: new Date('2027-06-10T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, trackView: 'finish',
  }).returning();
  const [seat1, seat2] = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
  ]).returning();

  await seedOrderBundle(day!.id, stand!.id, seat1!.id, {
    code: 'RR23456789', userId: 'u-real-buyer', holderId: 'u-real-holder', staffId: 'u-real-staff',
    isDemo: false, ticketCode: REAL_TICKET_CODE, gatewayRef: 'pi_real_secret_123',
    chargeRef: 'ch_real_secret_456', cardLast4: '4242', refundRef: 're_real_secret_789',
    refundNote: 'VIP real customer apology note', refundKey: 'admin_order:real',
  });
  await seedOrderBundle(day!.id, stand!.id, seat2!.id, {
    code: 'RR98765432', userId: 'u-demo-buyer', holderId: 'u-demo-buyer', staffId: 'u-demo-admin',
    isDemo: true, ticketCode: DEMO_TICKET_CODE, gatewayRef: 'pi_demo_ok_123',
    chargeRef: 'ch_demo_ok_456', cardLast4: '1111', refundRef: 're_demo_ok_789',
    refundNote: 'Demo order note', refundKey: 'admin_order:demo',
  });
}

async function seedOrderBundle(
  raceDayId: number,
  standId: number,
  seatId: number,
  cfg: {
    code: string; userId: string; holderId: string; staffId: string; isDemo: boolean;
    ticketCode: string; gatewayRef: string; chargeRef: string; cardLast4: string;
    refundRef: string; refundNote: string; refundKey: string;
  },
) {
  const paidAt = new Date('2027-06-01T10:05:00Z');
  const [ord] = await db.insert(orders).values({
    code: cfg.code, userId: cfg.userId, raceDayId, status: 'partially_refunded',
    currency: 'JPY', totalMinor: 5000, locale: 'en', expiresAt: new Date('2027-06-01T10:20:00Z'),
    isDemo: cfg.isDemo,
  }).returning();
  const [item] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId, seatId, standId, priceMinor: 5000, currency: 'JPY',
  }).returning();
  const [tkt] = await db.insert(tickets).values({
    code: cfg.ticketCode, orderId: ord!.id, orderItemId: item!.id, raceDayId, seatId,
    holderId: cfg.holderId, status: 'used', usedAt: new Date('2027-06-10T00:30:00Z'),
  }).returning();
  await db.insert(checkIns).values({
    ticketId: tkt!.id, raceDayId, staffId: cfg.staffId, gate: 'Main', result: 'admitted',
    reason: 'ok', checkedInAt: new Date('2027-06-10T00:30:00Z'),
  });
  const [pay] = await db.insert(payments).values({
    orderId: ord!.id, gateway: 'stripe', gatewayRef: cfg.gatewayRef, chargeRef: cfg.chargeRef,
    amountMinor: 5000, currency: 'JPY', status: 'succeeded', cardBrand: 'visa',
    cardLast4: cfg.cardLast4, paidAt,
  }).returning();
  await db.insert(refunds).values({
    paymentId: pay!.id, orderId: ord!.id, amountMinor: 1000, reason: 'admin',
    note: cfg.refundNote, key: cfg.refundKey, status: 'succeeded', gatewayRef: cfg.refundRef,
    succeededAt: new Date('2027-06-02T12:00:00Z'),
  });
}

beforeEach(async () => {
  db = await createTestDb();
  await seedWorld();
  realOrderCode = 'RR23456789';
  demoOrderCode = 'RR98765432';
  realAdmin = { id: 'u-real-admin', name: 'Real Admin Secret', email: 'real-admin@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  demoAdmin = { id: 'u-demo-admin', name: 'Demo Admin', email: 'demo-admin@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: true };
});

describe('demo admin order detail redaction', () => {
  it('redacts every sensitive field on real orders and timeline for demo admin', async () => {
    const res = await getAdminOrderDetail(db, demoAdmin, realOrderCode);
    expect(res.ok).toBe(true);
    if (!res.ok || !res.value) throw new Error('order detail missing');
    const d = res.value;
    expect(d.demoProtected).toBe(true);
    expect(d.refundPreview.canRefund).toBe(false);
    expect(d.buyer).toEqual({ id: null, name: REDACTED_VALUE, email: REDACTED_EMAIL });
    expect(d.tickets[0]).toMatchObject({
      code: maskTicketCode(REAL_TICKET_CODE),
      holderId: null,
      holderName: REDACTED_VALUE,
      admittedStaffName: REDACTED_VALUE,
    });
    expect(d.payments[0]).toMatchObject({
      gatewayRef: REDACTED_VALUE,
      chargeRef: REDACTED_VALUE,
      cardLast4: '••••',
    });
    expect(d.refunds[0]).toMatchObject({ gatewayRef: REDACTED_VALUE, note: REDACTED_VALUE });
    expect(d.checkIns[0]).toMatchObject({
      ticketCode: maskTicketCode(REAL_TICKET_CODE),
      staffName: REDACTED_VALUE,
    });
    const raw = JSON.stringify(d);
    for (const secret of [
      'Alice Realbuyer', 'alice-real@example.com', 'Bob Realholder', 'Carol Realstaff',
      'u-real-buyer', 'u-real-holder', REAL_TICKET_CODE, 'pi_real_secret_123',
      'ch_real_secret_456', '4242', 're_real_secret_789', 'VIP real customer apology note',
    ]) {
      expect(raw).not.toContain(secret);
    }
    expect(d.timeline.find((e) => e.kind === 'payment_succeeded')?.gatewayRef).toBe(REDACTED_VALUE);
    expect(d.timeline.find((e) => e.kind === 'tickets_issued')?.detail).toBe(maskTicketCode(REAL_TICKET_CODE));
  });

  it('leaves demo orders unredacted for demo admin and real orders unredacted for real admin', async () => {
    const demoRes = await getAdminOrderDetail(db, demoAdmin, demoOrderCode);
    expect(demoRes.ok).toBe(true);
    if (!demoRes.ok || !demoRes.value) throw new Error('order detail missing');
    expect(demoRes.value.demoProtected).toBe(false);
    expect(demoRes.value.buyer).toEqual({ id: 'u-demo-buyer', name: 'Demo Buyer', email: 'demo-buyer@example.com' });
    expect(demoRes.value.tickets[0]?.code).toBe(DEMO_TICKET_CODE);
    expect(demoRes.value.payments[0]?.cardLast4).toBe('1111');
    expect(demoRes.value.refunds[0]?.note).toBe('Demo order note');

    const realRes = await getAdminOrderDetail(db, realAdmin, realOrderCode);
    expect(realRes.ok).toBe(true);
    if (!realRes.ok || !realRes.value) throw new Error('order detail missing');
    expect(realRes.value.demoProtected).toBe(false);
    expect(realRes.value.buyer).toEqual({ id: 'u-real-buyer', name: 'Alice Realbuyer', email: 'alice-real@example.com' });
    expect(realRes.value.tickets[0]?.code).toBe(REAL_TICKET_CODE);
    expect(realRes.value.payments[0]?.gatewayRef).toBe('pi_real_secret_123');
    expect(realRes.value.refunds[0]?.note).toBe('VIP real customer apology note');
  });
});

describe('demo admin order list and search redaction', () => {
  it('masks real buyer names in list and blocks searching real buyer names', async () => {
    const listRes = await listAdminOrders(db, demoAdmin, {});
    expect(listRes.ok).toBe(true);
    if (!listRes.ok) return;
    const realRow = listRes.value.items.find((o) => o.code === realOrderCode);
    const demoRow = listRes.value.items.find((o) => o.code === demoOrderCode);
    expect(realRow?.buyerName).toBe(REDACTED_VALUE);
    expect(realRow?.buyerEmail).toBe(REDACTED_EMAIL);
    expect(demoRow?.buyerName).toBe('Demo Buyer');
    expect(demoRow?.buyerEmail).toBe('demo-buyer@example.com');

    const probeReal = await listAdminOrders(db, demoAdmin, { q: 'Alice Realbuyer' });
    expect(probeReal.ok).toBe(true);
    if (probeReal.ok) expect(probeReal.value.total).toBe(0);

    const probeDemo = await listAdminOrders(db, demoAdmin, { q: 'Demo Buyer' });
    expect(probeDemo.ok).toBe(true);
    if (probeDemo.ok) expect(probeDemo.value.items.map((o) => o.code)).toEqual([demoOrderCode]);

    const realAdminProbe = await listAdminOrders(db, realAdmin, { q: 'Alice Realbuyer' });
    expect(realAdminProbe.ok).toBe(true);
    if (realAdminProbe.ok) expect(realAdminProbe.value.items.map((o) => o.code)).toEqual([realOrderCode]);
  });
});

describe('demo admin audit and overview isolation', () => {
  it('hides real admin and system audit entries from demo admin in listAudit and getAdminOverview', async () => {
    await db.transaction(async (tx) => {
      await recordAudit(tx as unknown as Db, {
        actorId: realAdmin.id, action: 'order.refund', entity: 'order', entityId: realOrderCode,
        before: { status: 'paid' }, after: { note: 'Secret real refund note' },
      });
      await recordAudit(tx as unknown as Db, {
        actorId: null, action: 'system.reconcile', entity: 'order', entityId: realOrderCode,
        before: null, after: { note: 'System real order note' },
      });
      await recordAudit(tx as unknown as Db, {
        actorId: demoAdmin.id, action: 'order.refund', entity: 'order', entityId: demoOrderCode,
        before: { status: 'paid' }, after: { note: 'Demo refund note' },
      });
    });

    const demoAudit = await listAudit(db, demoAdmin, {});
    expect(demoAudit.ok).toBe(true);
    if (!demoAudit.ok) return;
    expect(demoAudit.value.total).toBe(1);
    expect(demoAudit.value.items[0]?.actorId).toBe(demoAdmin.id);
    expect(JSON.stringify(demoAudit.value)).not.toContain('Real Admin Secret');
    expect(JSON.stringify(demoAudit.value)).not.toContain('Secret real refund note');
    expect(JSON.stringify(demoAudit.value)).not.toContain('System real order note');

    const demoOverview = await getAdminOverview(db, demoAdmin);
    expect(demoOverview.ok).toBe(true);
    if (!demoOverview.ok) return;
    expect(demoOverview.value.auditTotal).toBe(1);
    expect(demoOverview.value.recentAudit).toHaveLength(1);
    expect(demoOverview.value.recentAudit[0]?.actorId).toBe(demoAdmin.id);

    const realAudit = await listAudit(db, realAdmin, {});
    expect(realAudit.ok).toBe(true);
    if (realAudit.ok) expect(realAudit.value.total).toBe(3);

    const realOverview = await getAdminOverview(db, realAdmin);
    expect(realOverview.ok).toBe(true);
    if (realOverview.ok) expect(realOverview.value.auditTotal).toBe(3);
  });
});
