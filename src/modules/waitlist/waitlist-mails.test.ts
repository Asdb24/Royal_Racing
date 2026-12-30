import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, settings, users, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import {
  createOutboxHandlers,
  waitlistCancelledMail,
  waitlistOfferMail,
  waitlistSkippedMail,
} from '@/modules/mail';
import { runJobs, runOutbox } from '@/modules/outbox';
import { createSimulatorGateway } from '@/modules/payments';
import { cancelTicket } from '@/modules/tickets';
import { advanceAllWaitlists, joinWaitlist } from './index';
import { buyReservedSeats, seedWaitlistWorld, type WaitlistTestWorld } from './waitlist-test-fixtures';

let db: Db;
let fx: WaitlistTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedWaitlistWorld(db, { finishCapacity: 1 });
});

describe('waitlist mails and outbox integration', () => {
  it('renders en/ja/vi templates without em dashes and includes wheelchair note when requested', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const offer = waitlistOfferMail(locale, {
        name: 'Taro\r\nBcc:evil@example.com', venue: 'Tokyo', date: '2027-05-30', stand: 'Finish',
        quantity: 2, priceFormatted: '¥10,000', minutes: 30, expiresAt: '2027-05-30T10:30:00Z',
        includesWheelchairSeats: true, claimUrl: 'https://example.com/account/waitlist',
      });
      const skip = waitlistSkippedMail(locale, {
        name: 'Taro', venue: 'Tokyo', date: '2027-05-30', stand: 'Finish',
        quantity: 2, limit: 6, waitlistUrl: 'https://example.com/account/waitlist',
      });
      const closed = waitlistCancelledMail(locale, {
        name: 'Taro', venue: 'Tokyo', date: '2027-05-30', stand: 'Finish',
        raceDayUrl: 'https://example.com/race-days/tokyo-wl-day',
      });
      for (const mail of [offer, skip, closed]) {
        expect(mail.subject).not.toContain('—');
        expect(mail.subject).not.toContain('\n');
        expect(mail.text).not.toContain('—');
        expect(mail.html).not.toContain('—');
        if (locale === 'ja') {
          expect(mail.subject.startsWith('【Royal Racing】')).toBe(true);
        } else {
          expect(mail.subject.startsWith('[Royal Racing]')).toBe(false);
        }
      }
      expect(offer.text).toMatch(/wheelchair|車椅子|xe lăn/i);
    }
  });
});

describe('waitlist outbox mail delivery', () => {
  it('uses settings values when delivering waitlist mails and suppresses demo/deleted users', async () => {
    await db.update(settings).set({ value: 45 }).where(eq(settings.key, 'waitlist_offer_minutes'));
    const bought = await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'mail_b1',
    });
    const j1 = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    const jDemo = await joinWaitlist(db, { userId: fx.demoUsers[0]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(j1.ok && jDemo.ok).toBe(true);
    await cancelTicket(db, { userId: fx.users[0]!, ticketCode: bought.tickets[0]!.code, expectedAmountMinor: 10000 });

    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const handlers = createOutboxHandlers({
      db,
      mailer: { async send(m) { sent.push({ to: m.to, subject: m.subject, text: m.text }); } },
      gateways: { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' }) },
      siteUrl: 'http://localhost:3000',
      verifySecret: 'v'.repeat(32),
      authSecret: 'a'.repeat(32),
    });
    const fixedExpiry = new Date('2027-05-20T18:30:00Z');
    const jobRes = await runJobs(db, {
      handlers,
      waitlistJobs: {
        advanceAllWaitlists: async () => {
          const res = await advanceAllWaitlists(db);
          await db.execute(sql`
            UPDATE waitlist_entries
            SET offer_expires_at = ${fixedExpiry.toISOString()}::timestamptz
            WHERE user_id = ${fx.users[1]!}
          `);
          return res;
        },
      },
    });
    expect(jobRes.waitlist?.totalOffered).toBe(1);
    expect((await runOutbox(db, handlers, { limit: 20 })).failed).toBe(0);
    const offerMails = sent.filter((m) => m.subject.includes('キャンセル待ち') || m.subject.includes('Seats ready'));
    expect(offerMails).toHaveLength(1);
    expect(offerMails[0]?.to).toBe(`${fx.users[1]}@example.com`);
    expect(offerMails[0]?.subject).toMatch(/45|キャンセル待ち/);
    expect(offerMails[0]?.text).toContain('2027年5月21日 03:30 JST');
    expect(offerMails[0]?.text).not.toContain('18:30');
    expect(offerMails[0]?.text).not.toContain('UTC');
    expect(offerMails[0]?.text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);

    await db.execute(sql`DELETE FROM outbox WHERE kind = 'waitlist_offer_mail'`);
    const [wlRow] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.userId, fx.users[1]!));
    await db.insert(outbox).values({ kind: 'waitlist_offer_mail', payload: { entryId: wlRow!.id }, dedupeKey: 'mail-del-test' });
    await db.delete(users).where(eq(users.id, fx.users[1]!));
    const beforeDelCount = sent.length;
    expect((await runOutbox(db, handlers, { limit: 20 })).failed).toBe(0);
    expect(sent).toHaveLength(beforeDelCount);
  });
});
