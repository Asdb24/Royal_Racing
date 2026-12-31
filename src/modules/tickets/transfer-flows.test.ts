import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, raceDays, seatClaims, settings, ticketTransfers, tickets, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminRefundOrder, getAdminOrderDetail } from '@/modules/admin';
import { holdSeats } from '@/modules/booking';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { checkIn } from '@/modules/gate';
import type { Viewer } from '@/modules/identity';
import { createOutboxHandlers, type MailMessage } from '@/modules/mail';
import { enqueue, OUTBOX_MAX_ATTEMPTS, retryDeadJob, runJobs, runOutbox } from '@/modules/outbox';
import { cancelRaceDay, createSimulatorGateway, getOrderView, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, seedAdminActor } from '@/modules/payments/settle-test-fixtures';
import { cancelTicket } from './cancel';
import { listTickets } from './list';
import { signTicket } from './qr';
import { acceptTransfer } from './transfer-accept';
import { createTransfer } from './transfer-create';
import { declineTransfer, recallTransfer } from './transfer-resolve';
import { returnTransferredTicket } from './transfer-return';
import { maskTicketCode } from './transfer-types';
import { listOutgoingTransfers, previewTransferByToken } from './transfer-views';

const TICKET_SECRET = 'flow-test-ticket-secret-0123456789abcdef';
const SIM_SECRET = 'flow-test-sim-secret-0123456789abcdefgh';
const SITE_URL = 'http://localhost:3000';

let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;
let sentMails: MailMessage[];
const sim = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: SITE_URL });

const makeHandlers = (failInvite = false) =>
  createOutboxHandlers({
    db, gateways: { simulator: sim }, siteUrl: SITE_URL, verifySecret: TICKET_SECRET, authSecret: 'a'.repeat(32),
    mailer: {
      async send(mail) {
        if (failInvite && mail.subject.includes('received a Royal Racing')) throw new Error('SMTP down');
        sentMails.push(mail);
      },
    },
  });

async function buyTicket(userIndex: number, seatId: number, ref: string) {
  const { order, payment } = await holdAndCreatePayment(db, fx, { userIndex, seatIds: [seatId], gatewayRef: ref, locale: 'en' });
  await settlePayment(db, makeSucceededEvent({ eventId: `ev_${ref}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }));
  const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
  return { order, ticket: ticket!, userId: fx.userIds[userIndex]! };
}

function extractLastToken(): string {
  const invite = sentMails.filter((m) => m.text.includes('/tickets/transfer/')).at(-1);
  const match = invite?.text.match(/\/tickets\/transfer\/([A-Za-z0-9_-]{43})/);
  if (!match?.[1]) throw new Error('Token not found in invite mail');
  return match[1];
}

async function createAndDeliver(senderId: string, ticketCode: string, toEmail: string) {
  const created = await createTransfer(db, { actorId: senderId, ticketCode, toEmail, ticketSecret: TICKET_SECRET });
  if (!created.ok) throw new Error(`createTransfer failed: ${created.error}`);
  await runOutbox(db, makeHandlers());
  return { transferId: created.value.transferId, expiresAt: created.value.expiresAt, token: extractLastToken() };
}

async function expectDemoInvitationClosedWhenDemoIsOff(token: string, orderId: number) {
  await db.update(orders).set({ isDemo: true }).where(eq(orders.id, orderId));
  vi.stubEnv('DEMO_MODE', 'false');
  expect(await previewTransferByToken(db, token, null)).toBeNull();
  vi.stubEnv('DEMO_MODE', 'true');
  expect(await previewTransferByToken(db, token, null)).not.toBeNull();
  vi.unstubAllEnvs();
  await db.update(orders).set({ isDemo: false }).where(eq(orders.id, orderId));
}

async function assertPostAcceptPrivacyAndGate(
  orderId: number,
  orderCode: string,
  senderId: string,
  recipientId: string,
  oldCode: string,
  newCode: string,
) {
  const oldQr = signTicket({ code: oldCode, qrVersion: 1 }, TICKET_SECRET);
  const qrCheck = await checkIn(db, { code: oldQr, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'gate-staff-1', scanId: 'scan-old-1', ticketSecret: TICKET_SECRET });
  expect(qrCheck.ok && qrCheck.value.status === 'INVALID' && qrCheck.value.reason === 'TICKET_NOT_FOUND').toBe(true);
  const manualCheck = await checkIn(db, { code: oldCode, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'gate-staff-1', scanId: 'scan-old-1', ticketSecret: TICKET_SECRET });
  expect(manualCheck.ok && manualCheck.value.status === 'INVALID' && manualCheck.value.reason === 'TICKET_NOT_FOUND').toBe(true);
  expect(await cancelTicket(db, { userId: senderId, ticketCode: oldCode, expectedAmountMinor: 10000 })).toEqual({ ok: false, error: 'NOT_FOUND' });

  const senderOrderView = await getOrderView(db, { userId: senderId, code: orderCode });
  expect(senderOrderView?.items[0]?.isTransferredOut).toBe(true);
  expect(senderOrderView?.items[0]?.ticketCode).toBe(maskTicketCode(newCode));
  expect((await listOutgoingTransfers(db, senderId))[0]?.ticketCodeMasked).toBe(maskTicketCode(newCode));

  const recList = await listTickets(db, recipientId, { ticketSecret: TICKET_SECRET });
  expect(recList[0]).toMatchObject({ isOriginalBuyer: false, orderCode: '', priceMinor: 0, invoiceNumbers: [] });
  const [claimAfter] = await db.select().from(seatClaims).where(eq(seatClaims.orderId, orderId));
  expect(claimAfter?.userId).toBe(recipientId);

  const adminDetail = await getAdminOrderDetail(db, admin, orderCode);
  expect(adminDetail.ok && adminDetail.value?.tickets[0]?.holderId).toBe(recipientId);
  expect(adminDetail.ok && adminDetail.value?.tickets[0]?.latestTransferStatus).toBe('accepted');
}

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBookingFixture(db, 4);
  admin = await seedAdminActor(db, 'admin-p7a');
  sentMails = [];
  await db.update(raceDays).set({ firstRaceAt: new Date(Date.now() + 10 * 86_400_000), gateOpen: true }).where(eq(raceDays.id, fx.raceDayId));
  await db.insert(users).values({ id: 'gate-staff-1', name: 'Gate Staff', email: 'gate1@example.com', emailVerified: true, role: 'gate', locale: 'en' });
});

describe('P7A transfer lifecycle, rotation, and gate checks', () => {
  it('completes create -> preview -> accept -> return, rotates codes/qrVersion, and blocks old QR/manual codes', async () => {
    await db.update(settings).set({ value: 24 }).where(eq(settings.key, 'transfer_expiry_hours'));
    const { order, ticket, userId: senderId } = await buyTicket(0, fx.finishSeats[0]!, 't1');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));

    const { transferId, expiresAt, token } = await createAndDeliver(senderId, ticket.code, rec!.email);
    expect((expiresAt.getTime() - Date.now()) / 3_600_000).toBeGreaterThan(23);
    expect((await listTickets(db, senderId, { ticketSecret: TICKET_SECRET }))[0]?.qrPayload).toBeNull();
    const [inviteJob] = await db.select().from(outbox).where(eq(outbox.kind, 'transfer_invite_mail'));
    expect((inviteJob?.payload as Record<string, unknown>).sealedToken).toBeUndefined();

    const gatePending = await checkIn(db, { code: ticket.code, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'gate-staff-1', ticketSecret: TICKET_SECRET });
    expect(gatePending.ok && gatePending.value.status === 'INVALID' && gatePending.value.reason === 'TICKET_TRANSFER_PENDING').toBe(true);
    expect(await cancelTicket(db, { userId: senderId, ticketCode: ticket.code, expectedAmountMinor: order.totalMinor })).toEqual({ ok: false, error: 'TRANSFER_PENDING' });

    const anonPreview = await previewTransferByToken(db, token, null);
    expect(anonPreview?.viewerMatch).toBe('anonymous');
    expect(JSON.stringify(anonPreview)).not.toContain(ticket.code);
    expect(JSON.stringify(anonPreview)).not.toContain(rec!.email);
    await expectDemoInvitationClosedWhenDemoIsOff(token, order.orderId);
    expect(await acceptTransfer(db, { actorId: fx.userIds[2]!, token })).toEqual({ ok: false, error: 'EMAIL_MISMATCH' });

    const accepted = await acceptTransfer(db, { actorId: rec!.id, token });
    if (!accepted.ok) throw new Error(`accept failed: ${accepted.error}`);
    expect(accepted.value.transferId).toBe(transferId);
    await assertPostAcceptPrivacyAndGate(order.orderId, order.code, senderId, rec!.id, ticket.code, accepted.value.ticketCode);
    expect(await createTransfer(db, { actorId: rec!.id, ticketCode: accepted.value.ticketCode, toEmail: 'c@example.com', ticketSecret: TICKET_SECRET })).toEqual({ ok: false, error: 'NOT_FOUND' });

    const returned = await returnTransferredTicket(db, { actorId: rec!.id, ticketCode: accepted.value.ticketCode });
    if (!returned.ok) throw new Error(`return failed: ${returned.error}`);
    const bOld = await checkIn(db, { code: accepted.value.ticketCode, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'gate-staff-1', ticketSecret: TICKET_SECRET });
    expect(bOld.ok && bOld.value.status === 'INVALID' && bOld.value.reason === 'TICKET_NOT_FOUND').toBe(true);
    const aNew = await checkIn(db, { code: returned.value.ticketCode, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'gate-staff-1', ticketSecret: TICKET_SECRET });
    expect(aNew.ok && aNew.value.status === 'ADMITTED').toBe(true);
  });

  it('handles recall, decline, auto-expire, expirePendingTransfers, and dead-letter MISSING_SEALED_TOKEN', async () => {
    const { ticket, userId: senderId } = await buyTicket(0, fx.finishSeats[1]!, 't2');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));

    const c1 = await createAndDeliver(senderId, ticket.code, rec!.email);
    expect(await recallTransfer(db, { actorId: senderId, transferId: c1.transferId })).toEqual({ ok: true, value: { status: 'recalled' } });
    const c2 = await createAndDeliver(senderId, ticket.code, rec!.email);
    expect(await declineTransfer(db, { actorId: rec!.id, token: c2.token })).toEqual({ ok: true, value: { status: 'declined' } });

    const c3 = await createTransfer(db, { actorId: senderId, ticketCode: ticket.code, toEmail: rec!.email, ticketSecret: TICKET_SECRET });
    if (!c3.ok) throw new Error('c3 failed');
    await db.execute(sql`UPDATE ticket_transfers SET created_at = clock_timestamp() - interval '3 hours', expires_at = clock_timestamp() - interval '1 hour' WHERE id = ${c3.value.transferId}`);
    expect((await runJobs(db, { handlers: makeHandlers() })).expiredTransfers).toBe(1);
    expect((await db.select().from(ticketTransfers).where(eq(ticketTransfers.id, c3.value.transferId)))[0]?.status).toBe('expired');

    const cLazy = await createTransfer(db, { actorId: senderId, ticketCode: ticket.code, toEmail: rec!.email, ticketSecret: TICKET_SECRET });
    if (!cLazy.ok) throw new Error('cLazy failed');
    await db.execute(sql`UPDATE ticket_transfers SET created_at = clock_timestamp() - interval '3 hours', expires_at = clock_timestamp() - interval '1 hour' WHERE id = ${cLazy.value.transferId}`);
    expect(await recallTransfer(db, { actorId: senderId, transferId: cLazy.value.transferId })).toEqual({ ok: false, error: 'TRANSFER_EXPIRED' });
    const [lazyJob] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_cancelled_mail:expired:${cLazy.value.transferId}`}`);
    expect((lazyJob?.payload as Record<string, unknown> | undefined)?.reason).toBe('expired');

    const c4 = await createTransfer(db, { actorId: senderId, ticketCode: ticket.code, toEmail: rec!.email, ticketSecret: TICKET_SECRET });
    if (!c4.ok) throw new Error('c4 failed');
    await db.execute(sql`UPDATE outbox SET attempts = ${OUTBOX_MAX_ATTEMPTS - 1} WHERE dedupe_key = ${`transfer_invite_mail:${c4.value.transferId}`}`);
    await runOutbox(db, makeHandlers(true));
    const [deadRow] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${c4.value.transferId}`}`);
    expect((deadRow?.payload as Record<string, unknown>).sealedToken).toBeUndefined();
    expect(await retryDeadJob(db, admin, deadRow!.id)).toEqual({ ok: false, error: 'MISSING_SEALED_TOKEN' });
  });
});

describe('P7A refunds, paid-mail retry privacy, and account deletion triggers', () => {
  it('adminRefundOrder refunds buyer, masks codes, omits .ics on paid-mail retry, and notifies holder', async () => {
    const { order, ticket, userId: senderId } = await buyTicket(0, fx.finishSeats[0]!, 'rf1');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const { token } = await createAndDeliver(senderId, ticket.code, rec!.email);
    const acc = await acceptTransfer(db, { actorId: rec!.id, token });
    if (!acc.ok) throw new Error('acc failed');

    sentMails = [];
    await enqueue(db, { kind: 'order_paid_mail', payload: { orderId: order.orderId }, dedupeKey: 'retry-paid-test' });
    await runOutbox(db, makeHandlers());
    const paidRetry = sentMails.find((m) => m.subject.includes(order.code));
    expect(paidRetry?.text).toContain(maskTicketCode(acc.value.ticketCode));
    expect(paidRetry?.text).not.toContain(acc.value.ticketCode);
    expect(paidRetry?.attachments?.some((a) => a.contentType.startsWith('text/calendar'))).toBe(false);

    expect((await adminRefundOrder(db, admin, { orderId: order.orderId, expectedAmountMinor: order.totalMinor, note: 'test refund' })).ok).toBe(true);
    expect((await db.select().from(tickets).where(eq(tickets.id, ticket.id)))[0]?.status).toBe('cancelled');
    const [cancelJob] = await db.select().from(outbox).where(eq(outbox.kind, 'ticket_cancelled_mail'));
    expect(String((cancelJob?.payload as Record<string, unknown>).ticketCode)).toBe(maskTicketCode(acc.value.ticketCode));
    const holderJobs = await db.select().from(outbox).where(eq(outbox.kind, 'transfer_cancelled_mail'));
    expect(holderJobs.some((j) => (j.payload as Record<string, unknown>).recipient === 'holder')).toBe(true);
  });

  it('deletes sender and recipient safely without CHECK errors or lost refunds', async () => {
    const s1 = await buyTicket(0, fx.finishSeats[0]!, 'del1');
    const pendingHold = await holdSeats(db, { userId: s1.userId, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[3]!], locale: 'en' });
    if (!pendingHold.ok) throw new Error('pendingHold failed');
    const [r1] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const c1 = await createTransfer(db, { actorId: s1.userId, ticketCode: s1.ticket.code, toEmail: r1!.email, ticketSecret: TICKET_SECRET });
    if (!c1.ok) throw new Error('c1 failed');
    await db.delete(users).where(eq(users.id, s1.userId));
    expect((await db.select().from(orders).where(eq(orders.id, pendingHold.value.orderId)))[0]).toMatchObject({ status: 'cancelled', userId: null });
    expect((await db.select().from(ticketTransfers).where(eq(ticketTransfers.id, c1.value.transferId)))[0]).toMatchObject({ status: 'cancelled_by_system', fromUserId: null });
    const [ob1] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${c1.value.transferId}`}`);
    expect((ob1?.payload as Record<string, unknown>).sealedToken).toBeUndefined();

    const s2 = await buyTicket(2, fx.finishSeats[1]!, 'del2');
    const [r2] = await db.select().from(users).where(eq(users.id, fx.userIds[3]!));
    const { transferId, token } = await createAndDeliver(s2.userId, s2.ticket.code, r2!.email);
    const acc2 = await acceptTransfer(db, { actorId: r2!.id, token });
    if (!acc2.ok) throw new Error('acc2 failed');
    await db.delete(users).where(eq(users.id, r2!.id));
    expect((await db.select().from(ticketTransfers).where(eq(ticketTransfers.id, transferId)))[0]).toMatchObject({ status: 'cancelled_by_system', toUserId: null });
    expect((await listOutgoingTransfers(db, s2.userId))[0]?.recipientDeleted).toBe(true);
    expect(await cancelTicket(db, { userId: s2.userId, ticketCode: acc2.value.ticketCode, expectedAmountMinor: s2.order.totalMinor })).toEqual({ ok: false, error: 'TICKET_TRANSFERRED' });
    const rdc = await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'storm' });
    expect(rdc.ok && rdc.value.refundedMinor === s1.order.totalMinor + s2.order.totalMinor).toBe(true);
  });

  it('keeps recipient ticket valid for check-in when original buyer deletes account, and blocks return', async () => {
    const s = await buyTicket(0, fx.finishSeats[2]!, 'del_buyer');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const { token } = await createAndDeliver(s.userId, s.ticket.code, rec!.email);
    const acc = await acceptTransfer(db, { actorId: rec!.id, token });
    if (!acc.ok) throw new Error('acc failed');
    await db.delete(users).where(eq(users.id, s.userId));
    expect(await returnTransferredTicket(db, { actorId: rec!.id, ticketCode: acc.value.ticketCode })).toEqual({ ok: false, error: 'ORIGINAL_BUYER_DELETED' });
    const gateRes = await checkIn(db, { code: acc.value.ticketCode, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'gate-staff-1', ticketSecret: TICKET_SECRET });
    expect(gateRes.ok && gateRes.value.status === 'ADMITTED').toBe(true);
  });
});
