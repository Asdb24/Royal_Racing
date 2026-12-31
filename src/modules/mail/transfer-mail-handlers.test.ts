import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, outbox, raceDays, ticketTransfers, tickets, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { standDisplayName } from '@/lib/stand-names';
import type { Locale } from '@/modules/invoicing';
import { createTransfer, sealTransferToken } from '@/modules/tickets';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { MailMessage } from './templates';
import {
  handleTransferAcceptedMail,
  handleTransferCancelledMail,
  handleTransferInviteMail,
  handleTransferRecalledMail,
  handleTransferReturnedMail,
} from './transfer-mail-handlers';
import { resolveRecipientLocale } from './transfer-mail-locale';

const SECRET = 'mail-locale-test-secret-0123456789abcdef';
const SITE_URL = 'https://example.com';

let db: Db;
let fx: BookingPgFixture;
let sent: MailMessage[];
const deps = () => ({ db, mailer: { async send(m: MailMessage) { sent.push(m); } }, siteUrl: SITE_URL, verifySecret: SECRET });

async function seedOrderTicket(orderLocale: Locale, seatIndex: number, codeDigit: string) {
  const [ord] = await db.insert(orders).values({
    code: `RR234567${codeDigit}9`, userId: fx.userIds[0]!, raceDayId: fx.raceDayId,
    status: 'paid', currency: 'JPY', totalMinor: 10000, locale: orderLocale,
    expiresAt: new Date(Date.now() + 3600_000),
  }).returning();
  const [item] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId: fx.raceDayId, standId: fx.finishStandId,
    seatId: fx.finishSeats[seatIndex]!, priceMinor: 10000, currency: 'JPY',
  }).returning();
  const [tkt] = await db.insert(tickets).values({
    code: `T2345678${codeDigit}ABC`, orderId: ord!.id, orderItemId: item!.id,
    raceDayId: fx.raceDayId, seatId: fx.finishSeats[seatIndex]!, holderId: fx.userIds[0]!, status: 'valid',
  }).returning();
  return { orderId: ord!.id, ticketId: tkt!.id, ticketCode: tkt!.code };
}

async function seedPendingTransfer(ticketId: number, fromUserId: string, toEmail: string, expiresAt: Date) {
  const tokenHash = crypto.createHash('sha256').update(`${ticketId}:${toEmail}:${Date.now()}`).digest('hex');
  const [tr] = await db.insert(ticketTransfers).values({
    ticketId, fromUserId, toEmail, tokenHash,
    status: 'pending', expiresAt,
  }).returning();
  return tr!.id;
}

async function setUserLocale(userId: string, locale: Locale) {
  await db.update(users).set({ locale }).where(eq(users.id, userId));
}

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBookingFixture(db, 4);
  sent = [];
  await db.update(raceDays).set({ firstRaceAt: new Date('2027-05-30T02:00:00Z') }).where(eq(raceDays.id, fx.raceDayId));
});

describe('resolveRecipientLocale', () => {
  it('prefers real account locale over payload/outbox/sender/order locales and ignores demo accounts', async () => {
    const order = await seedOrderTicket('en', 0, '2');
    const transferId = await seedPendingTransfer(order.ticketId, fx.userIds[0]!, 'real@example.com', new Date('2027-05-25T18:30:00Z'));
    await db.insert(users).values({ id: 'u-real-ja', name: 'Real', email: '  REAL@Example.com  ', emailVerified: true, role: 'customer', locale: 'ja', isDemo: false });
    expect(await resolveRecipientLocale(db, 'real@example.com', { payloadLocale: 'vi', transferId, fallbackUserId: fx.userIds[0]!, orderLocale: 'en' })).toBe('ja');

    await db.insert(users).values({
      id: 'u-demo-ja', name: 'Demo', email: 'only-demo@example.com', emailVerified: true,
      role: 'customer', locale: 'ja', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 3600_000),
    });
    expect(await resolveRecipientLocale(db, 'only-demo@example.com', { payloadLocale: 'vi', transferId, fallbackUserId: fx.userIds[0]!, orderLocale: 'en' })).toBe('vi');
  });

  it('uses outbox transfer_invite_mail locale before sender and order locales', async () => {
    await setUserLocale(fx.userIds[0]!, 'vi');
    const order = await seedOrderTicket('en', 1, '3');
    const transferId = await seedPendingTransfer(order.ticketId, fx.userIds[0]!, 'guest-outbox@example.com', new Date('2027-05-25T18:30:00Z'));
    await db.insert(outbox).values({
      kind: 'transfer_invite_mail',
      payload: { locale: 'ja' },
      dedupeKey: `transfer_invite_mail:${transferId}`,
    });
    expect(await resolveRecipientLocale(db, 'guest-outbox@example.com', { transferId, fallbackUserId: fx.userIds[0]!, orderLocale: 'en' })).toBe('ja');
  });

  it('uses fallbackUserId sender locale when no recipient account, payload locale, or outbox row exists', async () => {
    await setUserLocale(fx.userIds[0]!, 'vi');
    expect(await resolveRecipientLocale(db, 'guest-sender@example.com', { transferId: null, fallbackUserId: fx.userIds[0]!, orderLocale: 'en' })).toBe('vi');
    expect(await resolveRecipientLocale(db, 'guest-sender@example.com', { transferId: 999_999, fallbackUserId: fx.userIds[0]!, orderLocale: 'en' })).toBe('vi');
  });

  it('falls back to orderLocale when no recipient account, payload locale, outbox row, or sender exists', async () => {
    expect(await resolveRecipientLocale(db, 'guest-order@example.com', { transferId: null, fallbackUserId: null, orderLocale: 'ja' })).toBe('ja');
    expect(await resolveRecipientLocale(db, 'guest-order@example.com', { transferId: 999_999, fallbackUserId: 'missing-user-id', orderLocale: 'ja' })).toBe('ja');
  });
});

describe('recipient locale for transfer invite, recall, and pending cancel mails', () => {
  it('uses recipient account locale at send time, updates after locale change, and matches stand/venue/date/link', async () => {
    await setUserLocale(fx.userIds[0]!, 'en');
    await setUserLocale(fx.userIds[1]!, 'ja');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const { orderId, ticketId } = await seedOrderTicket('en', 0, '3');
    const transferId = await seedPendingTransfer(ticketId, fx.userIds[0]!, rec!.email, new Date('2027-05-25T18:30:00Z'));
    const rawToken = 'a'.repeat(43);
    const sealedToken = sealTransferToken(rawToken, SECRET);

    await handleTransferInviteMail(deps(), { transferId, ticketId, orderId, sealedToken, locale: 'en', fromName: 'Alice' });
    const inviteJa = sent[0]!;
    expect(inviteJa.subject).toBe('【Royal Racing】チケット譲渡のご案内');
    expect(inviteJa.text).toContain('東京競馬場');
    expect(inviteJa.text).toContain(standDisplayName('finish', 'left').ja);
    expect(inviteJa.text).toContain('2027年5月26日 03:30 JST');
    expect(inviteJa.text).toContain(`${SITE_URL}/ja/tickets/transfer/${rawToken}`);

    // Recipient changes locale after invite creation: recall and cancel must reflect send-time locale.
    await setUserLocale(fx.userIds[1]!, 'vi');
    await handleTransferRecalledMail(deps(), { transferId, ticketId, orderId, toEmail: rec!.email });
    expect(sent[1]!.subject).toBe('Lời mời chuyển vé đã bị rút lại');
    expect(sent[1]!.text).toContain(standDisplayName('finish', 'left').vi);

    await handleTransferCancelledMail(deps(), { transferId, ticketId, orderId, recipient: 'pending_recipient', reason: 'admin' });
    expect(sent[2]!.subject).toBe('Lời mời chuyển vé đã hết hiệu lực');
    expect(sent[2]!.text).toContain(standDisplayName('finish', 'left').vi);
  });

  it('uses newly created account locale for recall/cancel when account is created after invite', async () => {
    await setUserLocale(fx.userIds[0]!, 'en');
    const { ticketCode } = await seedOrderTicket('en', 1, '4');
    const guestEmail = 'late-signup@example.com';
    const created = await createTransfer(db, { actorId: fx.userIds[0]!, ticketCode, toEmail: guestEmail, ticketSecret: SECRET });
    if (!created.ok) throw new Error(created.error);

    await db.insert(users).values({ id: 'u-late-ja', name: 'Late', email: guestEmail, emailVerified: true, role: 'customer', locale: 'ja', isDemo: false });
    await handleTransferRecalledMail(deps(), { transferId: created.value.transferId, toEmail: guestEmail });
    await handleTransferCancelledMail(deps(), { transferId: created.value.transferId, recipient: 'pending_recipient', reason: 'race_day_cancelled' });

    expect(sent[0]!.subject).toBe('【Royal Racing】チケット譲渡取り消しのお知らせ');
    expect(sent[1]!.subject).toBe('【Royal Racing】譲渡手続き中止のお知らせ');
  });

  it('falls back to sender locale at invite creation for non-account recipients even if sender changes locale', async () => {
    await setUserLocale(fx.userIds[0]!, 'vi');
    const { ticketCode, ticketId } = await seedOrderTicket('en', 2, '5');
    const guestEmail = 'no-account@example.com';
    const created = await createTransfer(db, { actorId: fx.userIds[0]!, ticketCode, toEmail: guestEmail, ticketSecret: SECRET });
    if (!created.ok) throw new Error(created.error);

    const [inviteJob] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${created.value.transferId}`}`);
    const payload = inviteJob!.payload as Record<string, unknown>;
    expect(payload.locale).toBe('vi');

    // Sender changes locale to ja after invite creation; non-account mails stay in vi.
    await setUserLocale(fx.userIds[0]!, 'ja');
    await handleTransferInviteMail(deps(), payload);
    await handleTransferRecalledMail(deps(), { transferId: created.value.transferId, ticketId, toEmail: guestEmail });
    await handleTransferCancelledMail(deps(), { transferId: created.value.transferId, ticketId, toEmail: guestEmail, recipient: 'pending_recipient', reason: 'admin' });

    expect(sent[0]!.subject).toBe('Bạn nhận được lời mời chuyển vé Royal Racing');
    expect(sent[0]!.text).toContain(`${SITE_URL}/vi/tickets/transfer/`);
    expect(sent[0]!.text).toContain(standDisplayName('finish', 'left').vi);
    expect(sent[1]!.subject).toBe('Lời mời chuyển vé đã bị rút lại');
    expect(sent[2]!.subject).toBe('Lời mời chuyển vé đã hết hiệu lực');
  });
});

describe('sender/holder account locales and non-disclosure of account existence', () => {
  it('uses current account locale for sender and holder on cancelled, accepted, and returned mails', async () => {
    await setUserLocale(fx.userIds[0]!, 'vi');
    await setUserLocale(fx.userIds[1]!, 'ja');
    const { orderId, ticketId } = await seedOrderTicket('en', 0, '6');
    const transferId = await seedPendingTransfer(ticketId, fx.userIds[0]!, 'x@example.com', new Date('2027-05-25T18:30:00Z'));

    await handleTransferCancelledMail(deps(), { transferId, ticketId, orderId, recipient: 'sender', reason: 'declined' });
    await handleTransferCancelledMail(deps(), { ticketId, orderId, holderId: fx.userIds[1]!, recipient: 'holder', reason: 'admin' });
    await handleTransferAcceptedMail(deps(), { ticketId, recipient: 'sender', fromUserId: fx.userIds[0]! });
    await handleTransferReturnedMail(deps(), { ticketId, recipient: 'recipient', toUserId: fx.userIds[1]! });

    expect(sent[0]!.subject).toBe('Lời mời chuyển vé bị từ chối');
    expect(sent[1]!.subject).toBe('【Royal Racing】保有チケット取り消しのお知らせ');
    expect(sent[2]!.subject).toBe('Vé của bạn đã được nhận');
    expect(sent[3]!.subject).toBe('【Royal Racing】チケット返却完了');
  });

  it('produces identical createTransfer response shape and outbox payload locale whether or not recipient exists', async () => {
    await setUserLocale(fx.userIds[0]!, 'en');
    await setUserLocale(fx.userIds[1]!, 'ja');
    const [existingRec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const t1 = await seedOrderTicket('vi', 0, '7');
    const t2 = await seedOrderTicket('vi', 1, '8');

    const rExisting = await createTransfer(db, { actorId: fx.userIds[0]!, ticketCode: t1.ticketCode, toEmail: existingRec!.email, ticketSecret: SECRET });
    const rMissing = await createTransfer(db, { actorId: fx.userIds[0]!, ticketCode: t2.ticketCode, toEmail: 'ghost@example.com', ticketSecret: SECRET });
    if (!rExisting.ok || !rMissing.ok) throw new Error('Expected both transfers to succeed');

    expect(Object.keys(rExisting.value).sort()).toEqual(Object.keys(rMissing.value).sort());
    const [jExisting] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${rExisting.value.transferId}`}`);
    const [jMissing] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${rMissing.value.transferId}`}`);
    const pExisting = jExisting!.payload as Record<string, unknown>;
    const pMissing = jMissing!.payload as Record<string, unknown>;

    expect(Object.keys(pExisting).sort()).toEqual(Object.keys(pMissing).sort());
    expect(pExisting.locale).toBe('en');
    expect(pMissing.locale).toBe('en');
  });
});
