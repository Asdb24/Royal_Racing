import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { lotteries, lotteryEntries, orderItems, orders, ticketTransfers, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBallotWorld, type BallotTestWorld } from '@/modules/ballot/ballot-test-fixtures';
import { sealTransferToken } from '@/modules/tickets';
import { handleBallotLostMail, handleBallotWonMail } from './ballot-mail-handlers';
import { ballotExpiredMail, ballotLostMail, ballotWonMail } from './ballot-mails';
import type { MailMessage } from './templates';
import { handleTransferInviteMail } from './transfer-mail-handlers';

const ISO_RE = /\d{4}-\d{2}-\d{2}T/;
const LONG_DASH_RE = /[\u2013\u2014\u2015\u2500]/;

async function seedBallotAndTransfer(db: Db, fx: BallotTestWorld) {
  const now = Date.now();
  const claimEnds = new Date('2027-05-20T18:30:00Z');
  const seed = crypto.randomBytes(32).toString('hex');
  const commit = crypto.createHash('sha256').update(seed).digest('hex');
  const digest = crypto.createHash('sha256').update('entries').digest('hex');
  const cipher = `v1:${'a'.repeat(24)}:${'b'.repeat(32)}:${'c'.repeat(128)}`;
  const [lot] = await db.insert(lotteries).values({
    raceDayId: fx.raceDayId, status: 'claim_window',
    registrationOpensAt: new Date(now - 7200_000), registrationClosesAt: new Date(now - 3600_000),
    claimWindowHours: 24, claimEndsAt: claimEnds, seedCommitment: commit, seedSecretCiphertext: cipher,
    seedRevealed: seed, entriesDigest: digest, standCapacities: { [fx.finishStandId]: 10 }, drawnAt: new Date(now - 1800_000),
  }).returning();
  const [wonEntry] = await db.insert(lotteryEntries).values({
    lotteryId: lot!.id, raceDayId: fx.raceDayId, venueId: fx.venueId, userId: fx.users[0]!, standId: fx.finishStandId,
    quantity: 1, status: 'won', drawRank: '1'.repeat(64), claimExpiresAt: claimEnds,
  }).returning();
  const [lostEntry] = await db.insert(lotteryEntries).values({
    lotteryId: lot!.id, raceDayId: fx.raceDayId, venueId: fx.venueId, userId: fx.users[1]!, standId: fx.finishStandId,
    quantity: 1, status: 'lost', drawRank: '2'.repeat(64),
  }).returning();
  const [ord] = await db.insert(orders).values({
    code: 'RR23456789', userId: fx.users[0]!, raceDayId: fx.raceDayId, status: 'paid',
    currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(now + 600_000),
  }).returning();
  const [item] = await db.insert(orderItems).values({
    orderId: ord!.id, raceDayId: fx.raceDayId, standId: fx.finishStandId,
    seatId: fx.finishSeats[0]!, priceMinor: 10000, currency: 'JPY',
  }).returning();
  const [tkt] = await db.insert(tickets).values({
    code: 'T23456789ABC', orderId: ord!.id, orderItemId: item!.id, raceDayId: fx.raceDayId,
    seatId: fx.finishSeats[0]!, holderId: fx.users[0]!, status: 'valid',
  }).returning();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const [tr] = await db.insert(ticketTransfers).values({
    ticketId: tkt!.id, fromUserId: fx.users[0]!, toEmail: 'friend@example.com',
    tokenHash: crypto.createHash('sha256').update(rawToken).digest('hex'),
    status: 'pending', expiresAt: new Date('2027-05-25T18:30:00Z'),
  }).returning();
  return { wonEntryId: wonEntry!.id, lostEntryId: lostEntry!.id, transferId: tr!.id, rawToken };
}

describe('ballot mail templates', () => {
  it.each(['en', 'ja', 'vi'] as const)('avoids deterministic general-sale promises, long dashes, and unsafe HTML in %s', (locale) => {
    const won = ballotWonMail(locale, {
      name: '<b>Alice</b>', venue: 'Tokyo', date: '2027-05-30', stand: 'Finish',
      quantity: 2, claimEnds: 'May 20, 2027, 18:00 GMT+9',
      chooseSeatsUrl: 'https://example.com/race-days/tokyo',
    });
    const lostCap = ballotLostMail(locale, {
      name: 'Alice', venue: 'Tokyo', date: '2027-05-30', stand: 'Finish',
      quantity: 2, reason: 'capacity', generalSaleAt: 'May 20, 2027, 18:00 GMT+9',
      proofUrl: 'https://example.com/ballot/1/proof',
    });
    const lostClosed = ballotLostMail(locale, {
      name: 'Alice', venue: 'Tokyo', date: '2027-05-30', stand: 'Finish',
      quantity: 2, reason: 'sales_closed', generalSaleAt: 'May 20, 2027, 18:00 GMT+9',
      proofUrl: 'https://example.com/ballot/1/proof',
    });
    const exp = ballotExpiredMail(locale, {
      name: 'Alice', venue: 'Tokyo', stand: 'Finish', quantity: 2, hours: 24,
      raceDayUrl: 'https://example.com/race-days/tokyo',
    });

    for (const m of [won, lostCap, lostClosed, exp]) {
      expect(m.subject).not.toMatch(LONG_DASH_RE);
      expect(m.text).not.toMatch(LONG_DASH_RE);
      expect(m.html).not.toMatch(LONG_DASH_RE);
    }
    expect(won.html).not.toContain('<b>Alice</b>');
    expect(won.html).toContain('&lt;b&gt;Alice&lt;/b&gt;');

    if (locale === 'en') {
      expect(won.text).toContain('if any');
      expect(won.text).toContain('may be offered to the waiting list or opened for general sale');
      expect(lostCap.text).toContain('after May 20, 2027, 18:00 GMT+9');
      expect(lostCap.text).toContain('if any');
      expect(lostCap.text).not.toContain('open for general sale on');
      expect(exp.text).toContain('if any');
      expect(exp.text).not.toContain('are now available in general sale');
    } else if (locale === 'ja') {
      expect(won.text).toContain('キャンセル待ち');
      expect(lostCap.text).toContain('キャンセル待ち');
      expect(exp.text).toContain('キャンセル待ち');
    } else {
      expect(won.text).toContain('danh sách chờ');
      expect(lostCap.text).toContain('danh sách chờ');
      expect(exp.text).toContain('danh sách chờ');
    }
  });
});

describe('ballot and transfer mail handlers formatting', () => {
  it('formats ballot and transfer deadlines with zero ISO timestamps', async () => {
    const db = await createTestDb();
    const fx = await seedBallotWorld(db);
    const ids = await seedBallotAndTransfer(db, fx);
    const sent: MailMessage[] = [];
    const mailer = { async send(m: MailMessage) { sent.push(m); } };
    const ballotDeps = { db, mailer, siteUrl: 'https://example.com' };
    const verifySecret = 'v'.repeat(32);

    await handleBallotWonMail(ballotDeps, { entryId: ids.wonEntryId });
    await handleBallotLostMail(ballotDeps, { entryId: ids.lostEntryId, reason: 'capacity' });
    await handleTransferInviteMail(
      { db, mailer, siteUrl: 'https://example.com', verifySecret },
      { transferId: ids.transferId, sealedToken: sealTransferToken(ids.rawToken, verifySecret), locale: 'en', fromName: 'Alice' },
    );

    expect(sent).toHaveLength(3);
    for (const m of sent) {
      expect(m.text).not.toMatch(ISO_RE);
      expect(m.html).not.toMatch(ISO_RE);
      expect(m.text).not.toMatch(LONG_DASH_RE);
      expect(m.html).not.toMatch(LONG_DASH_RE);
    }
    expect(sent[0]!.text).toContain('May 21, 2027');
    expect(sent[0]!.text).toContain('03:30');
    expect(sent[0]!.text).not.toContain('18:30');
    expect(sent[0]!.text).not.toContain('UTC');
    expect(sent[1]!.text).toContain('2027年5月21日');
    expect(sent[1]!.text).toContain('03:30');
    expect(sent[1]!.text).not.toContain('18:30');
    expect(sent[1]!.text).not.toContain('UTC');
    expect(sent[2]!.text).toContain('May 26, 2027');
    expect(sent[2]!.text).toContain('03:30');
    expect(sent[2]!.text).not.toContain('18:30');
    expect(sent[2]!.text).not.toContain('UTC');
  });
});
