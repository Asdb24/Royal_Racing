import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { outbox, ticketTransfers } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { signAlertUnsubToken } from '@/modules/alerts';
import { signInvoiceVerifyToken } from '@/modules/invoicing';
import {
  buyReservedTicket,
  RESALE_TEST_SECRET,
  seedResaleWorld,
} from '@/modules/resale/resale-test-fixtures';
import { acceptTransfer, createTransfer, declineTransfer, readTicket, recallTransfer, signTicket } from './index';
import { unsealTransferToken } from './transfer-types';

const SECRET = RESALE_TEST_SECRET;

async function setupTransfer() {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const bought = await buyReservedTicket(db, {
    userId: world.seller,
    raceDayId: world.raceDayId,
    seatIds: [world.finishSeats[0]!],
  });
  const code = bought.ticketCodes[0]!;
  const created = await createTransfer(db, {
    actorId: world.seller, ticketCode: code, toEmail: 'buyer1@example.com', ticketSecret: SECRET,
  });
  if (!created.ok) throw new Error(`createTransfer failed: ${created.error}`);
  const rows = await db.select().from(outbox).where(eq(outbox.kind, 'transfer_invite_mail'));
  const sealed = (rows[0]!.payload as { sealedToken: Parameters<typeof unsealTransferToken>[0] }).sealedToken;
  const token = unsealTransferToken(sealed, SECRET);
  if (!token) throw new Error('unsealTransferToken failed');
  return { db, world, code, transferId: created.value.transferId, token };
}

describe('transfer invite token replay and sealed token cleanup', () => {
  it('blocks replay after accept and strips sealedToken from outbox', async () => {
    const { db, world, transferId, token } = await setupTransfer();
    const first = await acceptTransfer(db, { actorId: world.buyer, token });
    expect(first.ok).toBe(true);

    const rows = await db.select().from(outbox).where(eq(outbox.kind, 'transfer_invite_mail'));
    expect((rows[0]!.payload as { sealedToken?: string }).sealedToken).toBeUndefined();

    const replayAccept = await acceptTransfer(db, { actorId: world.buyer, token });
    expect(replayAccept.ok).toBe(false);
    if (!replayAccept.ok) expect(replayAccept.error).toBe('TRANSFER_NOT_PENDING');

    const replayDecline = await declineTransfer(db, { actorId: world.buyer, token });
    expect(replayDecline.ok).toBe(false);
    if (!replayDecline.ok) expect(replayDecline.error).toBe('TRANSFER_NOT_PENDING');

    const replayRecall = await recallTransfer(db, { actorId: world.seller, transferId });
    expect(replayRecall.ok).toBe(false);
    if (!replayRecall.ok) expect(replayRecall.error).toBe('TRANSFER_NOT_PENDING');
  });

  it('blocks replay after decline, recall, and expiry', async () => {
    const d = await setupTransfer();
    expect((await declineTransfer(d.db, { actorId: d.world.buyer, token: d.token })).ok).toBe(true);
    const afterDecline = await acceptTransfer(d.db, { actorId: d.world.buyer, token: d.token });
    expect(!afterDecline.ok && afterDecline.error).toBe('TRANSFER_NOT_PENDING');

    const r = await setupTransfer();
    expect((await recallTransfer(r.db, { actorId: r.world.seller, transferId: r.transferId })).ok).toBe(true);
    const afterRecall = await acceptTransfer(r.db, { actorId: r.world.buyer, token: r.token });
    expect(!afterRecall.ok && afterRecall.error).toBe('TRANSFER_NOT_PENDING');

    const e = await setupTransfer();
    await e.db
      .update(ticketTransfers)
      .set({ createdAt: new Date(Date.now() - 120_000), expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(ticketTransfers.id, e.transferId));
    const afterExpire = await acceptTransfer(e.db, { actorId: e.world.buyer, token: e.token });
    expect(!afterExpire.ok && afterExpire.error).toBe('TRANSFER_EXPIRED');
  });

  it('enforces domain separation across QR, invoice verify, and alert unsubscribe tokens', () => {
    const inv = signInvoiceVerifyToken('RR-2027-000001', SECRET);
    const alert = signAlertUnsubToken({ alertId: 1, userId: 'u1' }, SECRET);
    const qr = signTicket({ code: 'T23456789ABC', qrVersion: 1 }, SECRET);
    expect(readTicket(inv, SECRET)).toBeNull();
    expect(readTicket(alert, SECRET)).toBeNull();
    expect(readTicket(qr, 'other-secret-0123456789abcdef0123456789')).toBeNull();
    expect(readTicket(qr, SECRET)).toEqual({ code: 'T23456789ABC', qrVersion: 1 });
  });
});
