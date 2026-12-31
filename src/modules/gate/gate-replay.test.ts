import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { raceDays, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { signInvoiceVerifyToken } from '@/modules/invoicing';
import {
  buyReservedTicket,
  RESALE_TEST_SECRET,
  seedResaleWorld,
  startAndSettleOrder,
} from '@/modules/resale/resale-test-fixtures';
import { createResaleListing, holdResaleListing } from '@/modules/resale';
import {
  acceptTransfer,
  createTransfer,
  returnTransferredTicket,
  signTicket,
} from '@/modules/tickets';
import { outbox } from '@/db/schema';
import { checkIn } from './check-in';
import { parseScanCode } from './parse-code';

const QR_SECRET = RESALE_TEST_SECRET;
const WRONG_SECRET = 'w'.repeat(40);

async function openGateAndBuy(seatIdx = 0) {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  await db.update(raceDays).set({ gateOpen: true }).where(eq(raceDays.id, world.raceDayId));
  const bought = await buyReservedTicket(db, {
    userId: world.seller,
    raceDayId: world.raceDayId,
    seatIds: [world.finishSeats[seatIdx]!],
  });
  const code = bought.ticketCodes[0]!;
  const [ticket] = await db.select().from(tickets).where(eq(tickets.code, code));
  return { db, world, code, ticket: ticket! };
}

async function readSealedTransferToken(db: Awaited<ReturnType<typeof createTestDb>>, transferId: number): Promise<string> {
  const rows = await db.select().from(outbox).where(eq(outbox.kind, 'transfer_invite_mail'));
  const match = rows.find((r) => (r.payload as { transferId?: number }).transferId === transferId);
  const { unsealTransferToken } = await import('@/modules/tickets/transfer-types');
  const sealed = (match!.payload as { sealedToken: Parameters<typeof unsealTransferToken>[0] }).sealedToken;
  const token = unsealTransferToken(sealed, QR_SECRET);
  if (!token) throw new Error('Failed to unseal transfer token');
  return token;
}

describe('QR replay attacks at gate', () => {
  it('blocks double entry after admission and rejects malformed/extended/wrong-secret/cross-domain tokens', async () => {
    const { db, world, code, ticket } = await openGateAndBuy();
    const qr = signTicket({ code, qrVersion: ticket.qrVersion }, QR_SECRET);

    const first = await checkIn(db, {
      code: qr, raceDayId: world.raceDayId, gate: 'North-1', staffId: world.gateStaff,
      ticketSecret: QR_SECRET, scanId: 'scan-1',
    });
    expect(first.ok && first.value.status).toBe('ADMITTED');

    const replayNewScan = await checkIn(db, {
      code: qr, raceDayId: world.raceDayId, gate: 'South-2', staffId: world.gateStaff,
      ticketSecret: QR_SECRET, scanId: 'scan-2',
    });
    expect(replayNewScan.ok && replayNewScan.value.status).toBe('ALREADY_USED');

    const invoiceToken = signInvoiceVerifyToken('RR-2027-000001', QR_SECRET);
    expect(parseScanCode(invoiceToken, QR_SECRET).ok).toBe(false);
    expect(parseScanCode(`${qr}A`, QR_SECRET).ok).toBe(false);
    expect(parseScanCode(qr.slice(0, -1), QR_SECRET).ok).toBe(false);
    expect(parseScanCode(qr, WRONG_SECRET).ok).toBe(false);
    expect(parseScanCode(`rr1.${code}.${ticket.qrVersion}.${qr.split('.')[3]}`, QR_SECRET).ok).toBe(false);
  });

  it('rejects old owner QR after ticket transfer and after ticket return', async () => {
    const { db, world, code, ticket } = await openGateAndBuy();
    const oldQr = signTicket({ code, qrVersion: ticket.qrVersion }, QR_SECRET);

    const created = await createTransfer(db, {
      actorId: world.seller, ticketCode: code, toEmail: 'buyer1@example.com', ticketSecret: QR_SECRET,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // While pending transfer, QR must be rejected
    const whilePending = await checkIn(db, {
      code: oldQr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(whilePending.ok && whilePending.value.status === 'INVALID' && whilePending.value.reason).toBe('TICKET_TRANSFER_PENDING');

    const token = await readSealedTransferToken(db, created.value.transferId);
    const accepted = await acceptTransfer(db, { actorId: world.buyer, token });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;

    // Old QR must fail after transfer
    const afterTransfer = await checkIn(db, {
      code: oldQr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(afterTransfer.ok && afterTransfer.value.status).toBe('INVALID');

    const [transferredTicket] = await db.select().from(tickets).where(eq(tickets.code, accepted.value.ticketCode));
    const buyerQr = signTicket({ code: accepted.value.ticketCode, qrVersion: transferredTicket!.qrVersion }, QR_SECRET);

    const returned = await returnTransferredTicket(db, {
      actorId: world.buyer, ticketCode: accepted.value.ticketCode,
    });
    expect(returned.ok).toBe(true);

    // Recipient's QR must fail after return
    const afterReturn = await checkIn(db, {
      code: buyerQr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(afterReturn.ok && afterReturn.value.status).toBe('INVALID');
  });
});

describe('QR replay attacks after resale and cancellation', () => {
  it('rejects old owner QR while listed on resale and after resale completes', async () => {
    const { db, world, code, ticket } = await openGateAndBuy();
    const oldQr = signTicket({ code, qrVersion: ticket.qrVersion }, QR_SECRET);

    const listed = await createResaleListing(db, {
      actorId: world.seller, ticketCode: code, askPriceMinor: 8_000,
    });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;

    const whileListed = await checkIn(db, {
      code: oldQr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(whileListed.ok && whileListed.value.status === 'INVALID' && whileListed.value.reason).toBe('TICKET_ON_RESALE');

    const held = await holdResaleListing(db, { buyerId: world.buyer, listingId: listed.value.id, locale: 'en' });
    expect(held.ok).toBe(true);
    if (!held.ok) return;
    const settled = await startAndSettleOrder(db, world.buyer, held.value.order.orderId, held.value.order.code);
    expect(settled.outcome).toBe('PAID');

    const afterSold = await checkIn(db, {
      code: oldQr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(afterSold.ok && afterSold.value.status === 'INVALID' && afterSold.value.reason).toBe('TICKET_CANCELLED');
  });

  it('rejects QR after ticket cancelled or race day cancelled', async () => {
    const { db, world, code, ticket } = await openGateAndBuy();
    const qr = signTicket({ code, qrVersion: ticket.qrVersion }, QR_SECRET);

    await db.update(tickets).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(tickets.id, ticket.id));
    const afterCancel = await checkIn(db, {
      code: qr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(afterCancel.ok && afterCancel.value.status === 'INVALID' && afterCancel.value.reason).toBe('TICKET_CANCELLED');

    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, world.raceDayId));
    const afterDayCancel = await checkIn(db, {
      code: qr, raceDayId: world.raceDayId, gate: 'Main', staffId: world.gateStaff, ticketSecret: QR_SECRET,
    });
    expect(afterDayCancel.ok).toBe(false);
    if (!afterDayCancel.ok) expect(afterDayCancel.error).toBe('GATE_NOT_OPEN');
  });
});
