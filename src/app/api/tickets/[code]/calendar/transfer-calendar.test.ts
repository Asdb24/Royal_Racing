import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { raceDays, tickets, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBookingFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { createOutboxHandlers, type MailMessage } from '@/modules/mail';
import { runOutbox } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent } from '@/modules/payments/settle-test-fixtures';
import { acceptTransfer, createTransfer } from '@/modules/tickets';
import { handleTicketCalendarRequest } from './calendar-response';

const TICKET_SECRET = 'cal-transfer-secret-0123456789abcdefghij';
const SITE_URL = 'http://localhost:3000';
const sim = createSimulatorGateway({ secret: 'cal-transfer-sim-0123456789abcdefghijklm', siteUrl: SITE_URL });

describe('GET /api/tickets/[code]/calendar after transfer', () => {
  it('lets recipient download ICS without original buyer orderCode and returns 404 to old buyer', async () => {
    const db = await createTestDb();
    const fx = await seedBookingFixture(db, 2);
    await db.update(raceDays).set({ firstRaceAt: new Date(Date.now() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
    const { order, payment } = await holdAndCreatePayment(db, fx, {
      userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: 'cal_tr_1', locale: 'en',
    });
    await settlePayment(db, makeSucceededEvent({
      eventId: 'cal_tr_e1', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor,
    }));
    const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
    const [sender] = await db.select().from(users).where(eq(users.id, fx.userIds[0]!));
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));

    const created = await createTransfer(db, {
      actorId: sender!.id, ticketCode: ticket!.code, toEmail: rec!.email, ticketSecret: TICKET_SECRET,
    });
    if (!created.ok) throw new Error('createTransfer failed');
    const sent: MailMessage[] = [];
    await runOutbox(db, createOutboxHandlers({
      db, gateways: { simulator: sim }, siteUrl: SITE_URL, verifySecret: TICKET_SECRET, authSecret: 'a'.repeat(32),
      mailer: { async send(m) { sent.push(m); } },
    }));
    const invite = sent.find((m) => m.text.includes('/tickets/transfer/'));
    const token = invite!.text.match(/\/tickets\/transfer\/([A-Za-z0-9_-]{43})/)![1]!;
    const acc = await acceptTransfer(db, { actorId: rec!.id, token });
    if (!acc.ok) throw new Error('acceptTransfer failed');

    const recViewer: Viewer = { id: rec!.id, name: rec!.name, email: rec!.email, emailVerified: true, role: 'customer', locale: 'en' };
    const senderViewer: Viewer = { id: sender!.id, name: sender!.name, email: sender!.email, emailVerified: true, role: 'customer', locale: 'en' };

    const recIcs = await handleTicketCalendarRequest(
      new Request(`${SITE_URL}/api/tickets/${acc.value.ticketCode}/calendar`),
      { code: acc.value.ticketCode },
      { db, viewer: recViewer },
    );
    expect(recIcs.status).toBe(200);
    expect(await recIcs.text()).not.toContain(order.code);

    const oldOwnerRes = await handleTicketCalendarRequest(
      new Request(`${SITE_URL}/api/tickets/${acc.value.ticketCode}/calendar`),
      { code: acc.value.ticketCode },
      { db, viewer: senderViewer },
    );
    expect(oldOwnerRes.status).toBe(404);
  });
});
