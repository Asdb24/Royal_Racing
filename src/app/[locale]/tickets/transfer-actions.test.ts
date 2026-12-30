import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, payments, raceDays, seats, stands, tickets, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { hashTransferToken, unsealTransferToken, type SealedTransferToken } from '@/modules/tickets';
import {
  processAcceptTransfer,
  processCreateTransfer,
  processDeclineTransfer,
  processRecallTransfer,
  processReturnTicket,
} from './transfer-processors';

const SECRET = 'test-transfer-actions-secret-0123456789abcdef';

async function seedTransferFixture(): Promise<{ db: Db; ticketCode: string; raceDayId: number }> {
  const db = await createTestDb();
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 20 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 5000, 'JPY')`);
  await db.insert(users).values([
    { id: 'alice', name: 'Alice', email: 'alice@example.com', emailVerified: true, isDemo: false },
    { id: 'bob', name: 'Bob', email: 'bob@example.com', emailVerified: true, isDemo: false },
    { id: 'carol', name: 'Carol', email: 'carol@example.com', emailVerified: true, isDemo: false },
    { id: 'demo1', name: 'Demo', email: 'demo1@demo.invalid', emailVerified: true, isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
  ]);
  const held = await holdSeats(db, { userId: 'alice', raceDayId: day!.id, seatIds: [seat!.id], locale: 'en' });
  if (!held.ok) throw new Error('hold failed');
  await db.insert(payments).values({ orderId: held.value.orderId, gateway: 'simulator', gatewayRef: 'pay_t1', amountMinor: 5000, currency: 'JPY', status: 'open' });
  await settlePayment(db, {
    gateway: 'simulator', eventId: 'evt_t1', gatewayRef: 'pay_t1', type: 'succeeded',
    amountMinor: 5000, currency: 'JPY', chargeRef: 'ch_t1', paidAt: new Date(),
  });
  const [ticket] = await db.select().from(tickets);
  return { db, ticketCode: ticket!.code, raceDayId: day!.id };
}

async function readInviteToken(db: Db, transferId: number): Promise<string> {
  const [job] = await db.select().from(outbox).where(eq(outbox.dedupeKey, `transfer_invite_mail:${transferId}`));
  const sealed = (job!.payload as { sealedToken: SealedTransferToken }).sealedToken;
  return unsealTransferToken(sealed, SECRET);
}

describe('transfer server action processors', () => {
  it('validates email, preserves typed value, creates invite, and recalls', async () => {
    const { db, ticketCode } = await seedTransferFixture();
    const bad = await processCreateTransfer(db, {
      actorId: 'alice', ticketCode, toEmail: 'not-an-email', ticketSecret: SECRET,
    });
    expect(bad).toEqual({ ok: false, error: 'INVALID_EMAIL', preservedEmail: 'not-an-email' });

    const created = await processCreateTransfer(db, {
      actorId: 'alice', ticketCode, toEmail: 'Bob@Example.com', ticketSecret: SECRET,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const recalled = await processRecallTransfer(db, { actorId: 'alice', transferId: created.value.transferId });
    expect(recalled).toEqual({ ok: true });

    const recalledAgain = await processRecallTransfer(db, { actorId: 'alice', transferId: created.value.transferId });
    expect(recalledAgain).toEqual({ ok: false, error: 'TRANSFER_NOT_PENDING' });
  });

  it('rejects cross-realm demo recipient and handles decline / accept / return', async () => {
    const { db, ticketCode } = await seedTransferFixture();
    const cross = await processCreateTransfer(db, {
      actorId: 'alice', ticketCode, toEmail: 'demo1@demo.invalid', ticketSecret: SECRET,
    });
    expect(cross).toEqual({ ok: false, error: 'FORBIDDEN', preservedEmail: 'demo1@demo.invalid' });

    const first = await processCreateTransfer(db, {
      actorId: 'alice', ticketCode, toEmail: 'bob@example.com', ticketSecret: SECRET,
    });
    if (!first.ok) throw new Error('expected first invite');
    const tok1 = await readInviteToken(db, first.value.transferId);
    expect(hashTransferToken(tok1)).not.toBeNull();

    const wrong = await processAcceptTransfer(db, { actorId: 'carol', token: tok1 });
    expect(wrong).toEqual({ ok: false, error: 'EMAIL_MISMATCH' });

    const declined = await processDeclineTransfer(db, { actorId: 'bob', token: tok1 });
    expect(declined).toEqual({ ok: true });

    const second = await processCreateTransfer(db, {
      actorId: 'alice', ticketCode, toEmail: 'bob@example.com', ticketSecret: SECRET,
    });
    if (!second.ok) throw new Error('expected second invite');
    const tok2 = await readInviteToken(db, second.value.transferId);

    const accepted = await processAcceptTransfer(db, { actorId: 'bob', token: tok2 });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.value.ticketCode).not.toBe(ticketCode);

    const returned = await processReturnTicket(db, { actorId: 'bob', ticketCode: accepted.value.ticketCode });
    expect(returned.ok).toBe(true);
  });
});
