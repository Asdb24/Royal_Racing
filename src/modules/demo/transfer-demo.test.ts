import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, payments, raceDays, raceDayStands, seats, stands, ticketTransfers, tickets, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminRetryDeadJob } from '@/modules/admin';
import { holdSeats } from '@/modules/booking';
import { listDeadJobsPage, OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';
import {
  acceptTransfer,
  createTransfer,
  declineTransfer,
  hashTransferToken,
  previewTransferByToken,
  recallTransfer,
  returnTransferredTicket,
} from '@/modules/tickets';
import { checkDemoTransferAction, runDemoReset } from './index';
import { enableDemoModeForTest } from './demo-test-fixtures';

enableDemoModeForTest();

const TICKET_SECRET = 'demo-transfer-ticket-secret-0123456789ab';
const sim = createSimulatorGateway({ secret: 'demo-transfer-sim-secret-0123456789abcde', siteUrl: 'http://localhost:3000' });

let db: Db;
let dayId: number;
let seatIds: number[];

async function buySeat(userId: string, seatId: number, ref: string) {
  const held = await holdSeats(db, { userId, raceDayId: dayId, seatIds: [seatId], locale: 'en' });
  if (!held.ok) throw new Error(`hold failed: ${held.error.code}`);
  await db.insert(payments).values({
    orderId: held.value.orderId, gateway: 'simulator', gatewayRef: ref,
    amountMinor: held.value.totalMinor, currency: 'JPY', status: 'open',
  });
  await settlePayment(db, {
    gateway: 'simulator', eventId: `ev_${ref}`, gatewayRef: ref, type: 'succeeded',
    amountMinor: held.value.totalMinor, currency: 'JPY', chargeRef: `ch_${ref}`, paidAt: new Date(),
  });
  const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, held.value.orderId));
  return ticket!;
}

beforeEach(async () => {
  db = await createTestDb();
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-demo-tr', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const seatRows = await db.insert(seats).values([1, 2, 3, 4].map((number) => ({
    standId: stand!.id, block: 1, row: 'A', number, type: 'standard' as const,
  }))).returning();
  seatIds = seatRows.map((s) => s.id);
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-demo-tr-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  dayId = day!.id;
  await db.insert(raceDayStands).values({
    raceDayId: dayId, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY',
  });
  const future = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'real-a', name: 'Real A', email: 'real-a@example.com', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'real-b', name: 'Real B', email: 'real-b@example.com', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'demo-a', name: 'Demo A', email: 'demo-a@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: future },
    { id: 'demo-b', name: 'Demo B', email: 'demo-b@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: future },
    { id: 'demo-admin', name: 'Demo Admin', email: 'demo-admin@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: future },
  ]);
});

describe('demo isolation for ticket transfers', () => {
  it('blocks real and demo accounts from touching each other across all transfer operations and dead jobs', async () => {
    expect(checkDemoTransferAction({ isDemo: true }, 'createTransfer', { targetIsDemo: false })).toBe('FORBIDDEN');
    expect(checkDemoTransferAction({ isDemo: false }, 'acceptTransfer', { targetIsDemo: true })).toBe('FORBIDDEN');
    expect(checkDemoTransferAction({ isDemo: true }, 'acceptTransfer', { targetIsDemo: true })).toBe('ALLOW');

    const realTicket = await buySeat('real-a', seatIds[0]!, 'real-t1');
    const demoTicket = await buySeat('demo-a', seatIds[1]!, 'demo-t1');

    // Cross-realm create blocked both ways
    expect(await createTransfer(db, { actorId: 'real-a', ticketCode: realTicket.code, toEmail: 'demo-b@demo.invalid', ticketSecret: TICKET_SECRET })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await createTransfer(db, { actorId: 'demo-a', ticketCode: demoTicket.code, toEmail: 'real-b@example.com', ticketSecret: TICKET_SECRET })).toEqual({ ok: false, error: 'FORBIDDEN' });

    // Real creates transfer; insert a known token hash for direct cross-realm accept/preview/decline tests
    const realCreate = await createTransfer(db, { actorId: 'real-a', ticketCode: realTicket.code, toEmail: 'real-b@example.com', ticketSecret: TICKET_SECRET });
    if (!realCreate.ok) throw new Error('realCreate failed');
    const rawToken = 'A'.repeat(43);
    await db.update(ticketTransfers).set({ tokenHash: hashTransferToken(rawToken)! }).where(eq(ticketTransfers.id, realCreate.value.transferId));

    // Demo user cannot preview, accept, recall, decline, or return real transfer
    expect(await previewTransferByToken(db, rawToken, { id: 'demo-b', email: 'demo-b@demo.invalid', emailVerified: true, isDemo: true })).toBeNull();
    expect(await acceptTransfer(db, { actorId: 'demo-b', token: rawToken })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await recallTransfer(db, { actorId: 'demo-a', transferId: realCreate.value.transferId })).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await declineTransfer(db, { actorId: 'demo-b', token: rawToken })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await returnTransferredTicket(db, { actorId: 'demo-b', ticketCode: realTicket.code })).toEqual({ ok: false, error: 'NOT_FOUND' });

    // Demo admin cannot see or retry real transfer dead jobs
    await db.execute(sql`UPDATE outbox SET attempts = ${OUTBOX_MAX_ATTEMPTS} WHERE dedupe_key = ${`transfer_invite_mail:${realCreate.value.transferId}`}`);
    const demoDead = await listDeadJobsPage(db, { demoOnly: true });
    expect(demoDead.items).toHaveLength(0);
    const [realJob] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${realCreate.value.transferId}`}`);
    expect(await adminRetryDeadJob(db, { id: 'demo-admin', name: 'Demo Admin', email: 'demo-admin@demo.invalid', emailVerified: true, role: 'admin', locale: 'en', isDemo: true }, realJob!.id, { simulator: sim })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  });

  it('cleans demo ticket_transfers and related outbox entries during nightly demo reset while keeping real transfers', async () => {
    const realTicket = await buySeat('real-a', seatIds[2]!, 'real-reset');
    const demoTicket = await buySeat('demo-a', seatIds[3]!, 'demo-reset');

    const rc = await createTransfer(db, { actorId: 'real-a', ticketCode: realTicket.code, toEmail: 'real-b@example.com', ticketSecret: TICKET_SECRET });
    const dc = await createTransfer(db, { actorId: 'demo-a', ticketCode: demoTicket.code, toEmail: 'demo-b@demo.invalid', ticketSecret: TICKET_SECRET });
    expect(rc.ok && dc.ok).toBe(true);

    const reset = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(reset.ok).toBe(true);

    const remainingTransfers = await db.select().from(ticketTransfers);
    expect(remainingTransfers).toHaveLength(1);
    expect(remainingTransfers[0]?.ticketId).toBe(realTicket.id);

    const remainingInviteJobs = await db.select().from(outbox).where(eq(outbox.kind, 'transfer_invite_mail'));
    expect(remainingInviteJobs).toHaveLength(1);
    expect((remainingInviteJobs[0]?.payload as Record<string, unknown>).transferId).toBe(rc.ok ? rc.value.transferId : -1);
  });
});
