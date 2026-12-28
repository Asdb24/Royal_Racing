import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { buildPaymentGateways, cancelRaceDay } from '@/modules/payments';
import { handleJobsRequest } from './jobs-response';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<NextResponse> {
  const config = env();
  const database = db();
  const gateways = buildPaymentGateways();
  const mailer = createSmtpMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM });
  const handlers = createOutboxHandlers({
    db: database,
    mailer,
    gateways,
    siteUrl: config.SITE_URL,
    verifySecret: config.TICKET_SECRET,
  });
  return handleJobsRequest(request, {
    db: database,
    secret: config.JOBS_SECRET,
    jobsDeps: {
      handlers,
      cancelRaceDay: async (raceDayId) => {
        await cancelRaceDay(database, {
          raceDayId,
          actorId: 'system:jobs',
          note: 'Automatic refund for cancelled race day',
        });
      },
      secretsToRedact: [
        config.DATABASE_URL,
        config.SMTP_URL,
        config.TICKET_SECRET,
        config.PAYMENT_SIMULATOR_SECRET,
        config.JOBS_SECRET,
        config.STRIPE_SECRET_KEY ?? '',
        config.STRIPE_WEBHOOK_SECRET ?? '',
      ],
    },
  });
}
