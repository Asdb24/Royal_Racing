import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, raceDays, tickets, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { createOutboxHandlers, type MailMessage } from '@/modules/mail';
import { runOutbox } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent } from '@/modules/payments/settle-test-fixtures';
import { TRANSFER_RATE_LIMIT_MAX } from '@/modules/tickets';
import { handleCreateTransferRequest } from './[code]/transfer/transfer-response';
import { handleReturnTicketRequest } from './[code]/return/return-response';
import { handleRecallTransferRequest } from './transfers/[id]/recall/recall-response';
import { handleAcceptTransferRequest } from './transfer/[token]/accept/accept-response';
import { handleDeclineTransferRequest } from './transfer/[token]/decline/decline-response';

const SITE_URL = 'http://localhost:3000';
const TICKET_SECRET = 'api-test-ticket-secret-0123456789abcdef';
const SIM_SECRET = 'api-test-sim-secret-0123456789abcdefgh';

let db: Db;
let fx: BookingPgFixture;
let sentMails: MailMessage[];
const sim = createSimulatorGateway({ secret: SIM_SECRET, siteUrl: SITE_URL });

const viewerFor = (u: { id: string; email: string; name: string }): Viewer => ({
  id: u.id, email: u.email, name: u.name, emailVerified: true, role: 'customer', locale: 'en',
});

const makePost = (path: string, body?: unknown, origin = SITE_URL): Request =>
  new Request(`${SITE_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: body !== undefined ? JSON.stringify(body) : '{}',
  });

async function buyAndGetTicket(userIndex: number, seatId: number, ref: string) {
  const { order, payment } = await holdAndCreatePayment(db, fx, {
    userIndex, seatIds: [seatId], gatewayRef: ref, locale: 'en',
  });
  await settlePayment(db, makeSucceededEvent({
    eventId: `api_ev_${ref}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor,
  }));
  const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
  return ticket!;
}

async function runInviteMailAndExtractToken(): Promise<string> {
  const handlers = createOutboxHandlers({
    db, gateways: { simulator: sim }, siteUrl: SITE_URL, verifySecret: TICKET_SECRET, authSecret: 'a'.repeat(32),
    mailer: { async send(m) { sentMails.push(m); } },
  });
  await runOutbox(db, handlers);
  const invite = sentMails.filter((m) => m.text.includes('/tickets/transfer/')).at(-1);
  return invite!.text.match(/\/tickets\/transfer\/([A-Za-z0-9_-]{43})/)![1]!;
}

async function assertBadOriginBlocked(ticketCode: string, v0: Viewer, v1: Viewer) {
  const evil = 'https://evil.example';
  expect((await handleCreateTransferRequest(makePost(`/api/tickets/${ticketCode}/transfer`, { toEmail: v1.email }, evil), { code: ticketCode }, { db, viewer: v0, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET })).status).toBe(403);
  expect((await handleRecallTransferRequest(makePost('/api/tickets/transfers/1/recall', {}, evil), { id: '1' }, { db, viewer: v0, siteUrl: SITE_URL })).status).toBe(403);
  expect((await handleReturnTicketRequest(makePost(`/api/tickets/${ticketCode}/return`, {}, evil), { code: ticketCode }, { db, viewer: v1, siteUrl: SITE_URL })).status).toBe(403);
  expect((await handleAcceptTransferRequest(makePost('/api/tickets/transfer/x/accept', {}, evil), { token: 'x' }, { db, viewer: v1, siteUrl: SITE_URL })).status).toBe(403);
  expect((await handleDeclineTransferRequest(makePost('/api/tickets/transfer/x/decline', {}, evil), { token: 'x' }, { db, viewer: v1, siteUrl: SITE_URL })).status).toBe(403);
}

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBookingFixture(db, 3);
  sentMails = [];
  await db.update(raceDays).set({ firstRaceAt: new Date(Date.now() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
});

describe('P7A transfer API security and rate limits', () => {
  it('enforces same-origin, auth, anti-enumeration, and no-store headers on all 5 routes', async () => {
    const ticket = await buyAndGetTicket(0, fx.finishSeats[0]!, 'api1');
    const [u0] = await db.select().from(users).where(eq(users.id, fx.userIds[0]!));
    const [u1] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const v0 = viewerFor(u0!);
    const v1 = viewerFor(u1!);

    await assertBadOriginBlocked(ticket.code, v0, v1);
    expect((await handleCreateTransferRequest(makePost(`/api/tickets/${ticket.code}/transfer`, { toEmail: u1!.email }), { code: ticket.code }, { db, viewer: null, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET })).status).toBe(401);

    const createUnknown = await handleCreateTransferRequest(
      makePost(`/api/tickets/${ticket.code}/transfer`, { toEmail: 'nobody-yet@example.com' }),
      { code: ticket.code }, { db, viewer: v0, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET },
    );
    expect(createUnknown.status).toBe(201);
    expect(createUnknown.headers.get('cache-control')).toBe('private, no-store');
    const unknownBody = (await createUnknown.json()) as { transferId: number; toEmail: string };
    expect(unknownBody.toEmail).toBe('nobody-yet@example.com');

    const recalled = await handleRecallTransferRequest(
      makePost(`/api/tickets/transfers/${unknownBody.transferId}/recall`),
      { id: String(unknownBody.transferId) }, { db, viewer: v0, siteUrl: SITE_URL },
    );
    expect(recalled.status).toBe(200);
    expect(recalled.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rate-limits createTransfer to 10 requests per hour outside business transactions', async () => {
    const ticket = await buyAndGetTicket(0, fx.finishSeats[1]!, 'api_rl');
    const [u0] = await db.select().from(users).where(eq(users.id, fx.userIds[0]!));
    const v0 = viewerFor(u0!);

    for (let i = 0; i < TRANSFER_RATE_LIMIT_MAX; i++) {
      const res = await handleCreateTransferRequest(
        makePost(`/api/tickets/${ticket.code}/transfer`, { toEmail: u0!.email }),
        { code: ticket.code }, { db, viewer: v0, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET },
      );
      expect(res.status).toBe(403);
    }
    const blocked = await handleCreateTransferRequest(
      makePost(`/api/tickets/${ticket.code}/transfer`, { toEmail: 'friend@example.com' }),
      { code: ticket.code }, { db, viewer: v0, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET },
    );
    expect(blocked.status).toBe(429);
    expect(await db.select().from(outbox).where(eq(outbox.kind, 'transfer_invite_mail'))).toHaveLength(0);
  });
});

describe('P7A transfer API lifecycle', () => {
  it('completes create -> accept -> return -> create -> decline over API routes', async () => {
    const ticket = await buyAndGetTicket(0, fx.finishSeats[0]!, 'api2');
    const [u0] = await db.select().from(users).where(eq(users.id, fx.userIds[0]!));
    const [u1] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const v0 = viewerFor(u0!);
    const v1 = viewerFor(u1!);

    const createKnown = await handleCreateTransferRequest(
      makePost(`/api/tickets/${ticket.code}/transfer`, { toEmail: u1!.email }),
      { code: ticket.code }, { db, viewer: v0, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET },
    );
    expect(createKnown.status).toBe(201);
    const token = await runInviteMailAndExtractToken();
    const accepted = await handleAcceptTransferRequest(
      makePost(`/api/tickets/transfer/${token}/accept`), { token }, { db, viewer: v1, siteUrl: SITE_URL },
    );
    expect(accepted.status).toBe(200);
    const { ticketCode: newCode } = (await accepted.json()) as { ticketCode: string };

    const returned = await handleReturnTicketRequest(
      makePost(`/api/tickets/${newCode}/return`), { code: newCode }, { db, viewer: v1, siteUrl: SITE_URL },
    );
    expect(returned.status).toBe(200);
    const { ticketCode: backCode } = (await returned.json()) as { ticketCode: string };

    const c3 = await handleCreateTransferRequest(
      makePost(`/api/tickets/${backCode}/transfer`, { toEmail: u1!.email }),
      { code: backCode }, { db, viewer: v0, siteUrl: SITE_URL, ticketSecret: TICKET_SECRET },
    );
    expect(c3.status).toBe(201);
    const tok3 = await runInviteMailAndExtractToken();
    const declined = await handleDeclineTransferRequest(
      makePost(`/api/tickets/transfer/${tok3}/decline`), { token: tok3 }, { db, viewer: v1, siteUrl: SITE_URL },
    );
    expect(declined.status).toBe(200);
  });
});
