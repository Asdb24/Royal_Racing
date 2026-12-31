import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceAlerts, raceDays, raceSeries, races, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { handleRaceAlertMail } from './alert-mail-handler';
import { raceAlertMail } from './alert-mails';
import type { MailMessage } from './templates';

const ISO_RE = /\d{4}-\d{2}-\d{2}T/;
const LONG_DASH_RE = /[\u2013\u2014\u2015\u2500]/;

async function seedAlertTarget(db: Db) {
  await db.insert(users).values({
    id: 'u-alert-1', name: 'Alice', email: 'alice@example.com',
    emailVerified: true, role: 'customer', locale: 'en',
  });
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-alert-test', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場',
    country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-alert-day', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T02:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [series] = await db.insert(raceSeries).values({
    slug: 'tokyo-derby-alert', nameEn: 'Tokyo Yushun', nameJa: '東京優駿',
    sourceUrl: 'https://japanracing.jp/derby',
  }).returning();
  await db.insert(races).values({
    raceDayId: day!.id, seriesId: series!.id, season: 2027, grade: 'G1',
    distanceM: 2400, surface: 'turf', sourceGroup: 'jra-graded',
    sourceUrl: 'https://japanracing.jp/derby',
  });
  await db.insert(raceAlerts).values({
    userId: 'u-alert-1', raceDayId: day!.id,
    notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true,
  });
  return day!.id;
}

describe('raceAlertMail templates', () => {
  it.each(['en', 'ja', 'vi'] as const)('renders card layout, clickable unsub link, and standard DEMO footer in %s', (locale) => {
    for (const event of ['on_sale', 'date_confirmed', 'time_changed'] as const) {
      const unsubUrl = 'https://example.com/alerts/unsubscribe?token=abc&sig=1';
      const mail = raceAlertMail(locale, {
        event,
        name: 'Alice <script>alert(1)</script>\r\nBcc:evil@x.com',
        venue: 'Tokyo Racecourse\r\nX-Hdr:1',
        raceName: 'Derby',
        date: '2027-05-30',
        oldTime: 'May 30, 2027, 10:00 GMT+9',
        newTime: 'May 30, 2027, 11:00 GMT+9',
        raceDayUrl: 'https://example.com/race-days/tokyo',
        unsubUrl,
      });

      expect(mail.subject).not.toMatch(/[\r\n]/);
      expect(mail.subject).not.toMatch(LONG_DASH_RE);
      expect(mail.text).not.toMatch(LONG_DASH_RE);
      expect(mail.html).not.toMatch(LONG_DASH_RE);
      expect(mail.html).not.toContain('<script>');
      expect(mail.html).toContain('&lt;script&gt;');
      expect(mail.html).toContain('max-width:560px');
      expect(mail.html).toContain('#FAFAF7');
      expect(mail.html).toContain('#14553A');
      expect(mail.html).toContain('DEMO · Royal Racing');
      expect(mail.html).toContain('<a href="https://example.com/alerts/unsubscribe?token=abc&amp;sig=1"');
      expect(mail.text).toContain(unsubUrl);
      expect(mail.text).toContain('DEMO:');
      expect(mail.html).toContain('DEMO:');
    }
  });
});

describe('handleRaceAlertMail', () => {
  it('formats time_changed timestamps in venue and viewer time zones without ISO strings', async () => {
    const db = await createTestDb();
    const raceDayId = await seedAlertTarget(db);
    const sent: MailMessage[] = [];
    await handleRaceAlertMail(
      { db, mailer: { async send(m) { sent.push(m); } }, siteUrl: 'https://example.com', authSecret: 'a'.repeat(32) },
      {
        userId: 'u-alert-1', event: 'time_changed', raceDayId, actorIsDemo: false,
        changes: { oldFirstRaceAt: '2027-05-30T01:00:00.000Z', newFirstRaceAt: '2027-05-30T02:00:00.000Z' },
      },
    );
    expect(sent).toHaveLength(1);
    const mail = sent[0]!;
    expect(mail.text).not.toMatch(ISO_RE);
    expect(mail.html).not.toMatch(ISO_RE);
    expect(mail.text).toContain('May 30, 2027');
    expect(mail.text).toContain('10:00');
    expect(mail.text).toContain('11:00');
    expect(mail.text).toContain('EDT');
    expect(mail.html).toContain('<a href="https://example.com/alerts/unsubscribe?token=');
  });

  it('suppresses on_sale alert mail for closed and draft race days while sending date_confirmed and active on_sale', async () => {
    const db = await createTestDb();
    const raceDayId = await seedAlertTarget(db);
    const sendDeps = (sent: MailMessage[]) => ({
      db, mailer: { async send(m: MailMessage) { sent.push(m); } },
      siteUrl: 'https://example.com', authSecret: 'a'.repeat(32),
    });

    const activeSent: MailMessage[] = [];
    await handleRaceAlertMail(sendDeps(activeSent), { userId: 'u-alert-1', event: 'on_sale', raceDayId, actorIsDemo: false });
    expect(activeSent).toHaveLength(1);

    for (const status of ['closed', 'draft'] as const) {
      await db.update(raceDays).set({ status }).where(eq(raceDays.id, raceDayId));
      const onSaleSent: MailMessage[] = [];
      await handleRaceAlertMail(sendDeps(onSaleSent), { userId: 'u-alert-1', event: 'on_sale', raceDayId, actorIsDemo: false });
      expect(onSaleSent).toHaveLength(0);

      const confirmedSent: MailMessage[] = [];
      await handleRaceAlertMail(sendDeps(confirmedSent), { userId: 'u-alert-1', event: 'date_confirmed', raceDayId, actorIsDemo: false });
      expect(confirmedSent).toHaveLength(1);
    }
  });
});
