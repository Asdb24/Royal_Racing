import path from 'node:path';
import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { collectSecretsToRedact } from '@/modules/outbox';
import { buildPaymentGateways, reconcileCancelledRaceDay } from '@/modules/payments';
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
    demoMode: config.DEMO_MODE,
    dataDir: path.resolve(process.cwd(), 'data'),
    jobsDeps: {
      handlers,
      cancelRaceDay: async (raceDayId) => {
        await reconcileCancelledRaceDay(database, {
          raceDayId,
          note: 'Automatic refund for cancelled race day',
        });
      },
      secretsToRedact: collectSecretsToRedact(config),
    },
  });
}
