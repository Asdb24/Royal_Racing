import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createOnSalePackage, seedPackageWorld } from '@/modules/packages/package-test-fixtures';
import { createSimulatorGateway } from '@/modules/payments';
import { createOutboxHandlers } from './handlers';
import type { MailMessage } from './templates';

async function seedMultiDayOrder(db: Db) {
  const fx = await seedPackageWorld(db);
  const pkgId = await createOnSalePackage(db, fx.admin, fx);
  const [ord] = await db.insert(orders).values({
    code: 'RR23456789', userId: fx.users[0]!, raceDayId: fx.dayIds[0], packageId: pkgId,
    status: 'paid', currency: 'JPY', totalMinor: 18700, locale: 'en',
    expiresAt: new Date(Date.now() + 600_000),
  }).returning();
  const [item1] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId: fx.dayIds[0], standId: fx.finishStandId,
    seatId: fx.finishSeats[0]!, priceMinor: 8500, currency: 'JPY',
  }).returning();
  const [item2] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId: fx.dayIds[1], standId: fx.finishStandId,
    seatId: fx.finishSeats[0]!, priceMinor: 10200, currency: 'JPY',
  }).returning();
  await db.insert(tickets).values([
    {
      code: 'T23456789AAA', orderId: ord!.id, orderItemId: item1!.id,
      raceDayId: fx.dayIds[0], seatId: fx.finishSeats[0]!, holderId: fx.users[0]!,
      status: 'valid',
    },
    {
      code: 'T23456789BBB', orderId: ord!.id, orderItemId: item2!.id,
      raceDayId: fx.dayIds[1], seatId: fx.finishSeats[0]!, holderId: fx.users[0]!,
      status: 'valid',
    },
  ]);
  return ord!.id;
}

describe('order mail handlers', () => {
  it('lists all race days in handleOrderPaidMail and uses plural copy in handleTicketCancelledMail', async () => {
    const db = await createTestDb();
    const orderId = await seedMultiDayOrder(db);
    const sent: MailMessage[] = [];
    const handlers = createOutboxHandlers({
      db,
      mailer: { async send(m) { sent.push(m); } },
      gateways: { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' }) },
      siteUrl: 'http://localhost:3000',
      verifySecret: 'v'.repeat(32),
      authSecret: 'a'.repeat(32),
    });

    await handlers.order_paid_mail({ orderId });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('Jun 5, 2027; Jun 6, 2027');

    await handlers.ticket_cancelled_mail({
      orderId,
      ticketCode: 'T23456789AAA, T23456789BBB',
      ticketCodes: ['T23456789AAA', 'T23456789BBB'],
      refundMinor: 18700,
      currency: 'JPY',
    });
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toBe('Tickets cancelled (RR23456789)');
    expect(sent[1]!.text).toContain('2 tickets (T23456789AAA, T23456789BBB)');
  });
});
