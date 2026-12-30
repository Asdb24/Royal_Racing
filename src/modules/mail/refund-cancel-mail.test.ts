import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { orders, outbox } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminRefundOrder } from '@/modules/admin';
import { createSimulatorGateway } from '@/modules/payments';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';
import { createOutboxHandlers } from './handlers';
import type { MailMessage } from './templates';

it('names every ticket when the organiser refunds an order of two', async () => {
  const db = await createTestDb();
  const fx = await seedResaleWorld(db);
  const bought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 2) });
  const [order] = await db.select().from(orders).where(eq(orders.id, bought.orderId));
  const admin = { id: fx.admin, name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin' as const, locale: 'en' as const };
  const refunded = await adminRefundOrder(db, admin, { orderId: bought.orderId, expectedAmountMinor: order!.totalMinor, note: 'two tickets' });
  expect(refunded.ok).toBe(true);

  const sent: MailMessage[] = [];
  const handlers = createOutboxHandlers({
    db,
    mailer: { async send(m) { sent.push(m); } },
    gateways: { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' }) },
    siteUrl: 'http://localhost:3000',
    verifySecret: 'v'.repeat(32),
    authSecret: 'a'.repeat(32),
  });
  const [job] = await db.select().from(outbox).where(eq(outbox.kind, 'ticket_cancelled_mail'));
  await handlers.ticket_cancelled_mail(job!.payload as Record<string, unknown>);

  expect(sent[0]!.subject).toBe(`Tickets cancelled (${order!.code})`);
  for (const code of bought.ticketCodes) expect(sent[0]!.text).toContain(code);
});
