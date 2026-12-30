import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { inspectPdf } from '@/modules/invoicing/pdf/test-support/pdf-inspect';
import { runOutbox } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { listTickets } from '@/modules/tickets';
import { createOutboxHandlers } from './handlers';
import type { MailMessage } from './templates';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const TICKET_SECRET = 'mail-handler-secret-0123456789abcdef';
const sim = createSimulatorGateway({ secret: 'sim-mail-secret-0123456789abcdefgh', siteUrl: 'http://localhost:3000' });

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 5);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
});

afterAll(async () => {
  await pgDb.drop();
});

describe('outbox mail delivery and SMTP recovery', () => {
  it('SMTP hỏng thì vé vẫn có trong listTickets và thư được gửi khi SMTP chạy lại, đúng một lần', async () => {
    const { order, payment, userId } = await holdAndCreatePayment(db, fx, {
      seatIds: [fx.finishSeats[0]!], gatewayRef: 'mail_1', locale: 'en',
    });
    expect(await settlePayment(db, makeSucceededEvent({ eventId: 'mail_e1', gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor }))).toBe('PAID');

    let smtpUp = false;
    const sent: MailMessage[] = [];
    const handlers = createOutboxHandlers({
      db,
      gateways: { simulator: sim },
      siteUrl: 'http://localhost:3000',
      verifySecret: TICKET_SECRET,
      authSecret: 'a'.repeat(32),
      mailer: {
        async send(mail) {
          if (!smtpUp) throw new Error('SMTP connection refused');
          sent.push(mail);
        },
      },
    });

    const t0 = await dbNow(db);
    const failedRun = await runOutbox(db, handlers, { now: t0 });
    expect(failedRun.failed).toBe(1);
    expect(sent).toHaveLength(0);
    // Ticket is already safely visible in user's ticket list despite SMTP failure
    expect(await listTickets(db, userId, { ticketSecret: TICKET_SECRET })).toHaveLength(1);

    smtpUp = true;
    const retryRun = await runOutbox(db, handlers, { now: new Date(t0.getTime() + 60_000) });
    expect(retryRun.done).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.attachments).toHaveLength(2);
    const pdfAtt = sent[0]!.attachments!.find((a) => a.contentType === 'application/pdf')!;
    const icsAtt = sent[0]!.attachments!.find((a) => a.contentType.startsWith('text/calendar'))!;
    expect((await inspectPdf(pdfAtt.content as Uint8Array)).fullText).toContain('Invoice');
    expect(String(icsAtt.content)).toContain('BEGIN:VCALENDAR');

    // Re-running does not send duplicate mail
    const thirdRun = await runOutbox(db, handlers, { now: new Date(t0.getTime() + 120_000) });
    expect(thirdRun.claimed).toBe(0);
    expect(sent).toHaveLength(1);
  });
});
