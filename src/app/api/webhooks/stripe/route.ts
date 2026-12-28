import { after, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { runOutbox } from '@/modules/outbox';
import { buildPaymentGateways } from '@/modules/payments';
import { handleWebhookRequest } from '../shared';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<NextResponse> {
  const gateways = buildPaymentGateways();
  if (!gateways.stripe) {
    return NextResponse.json(
      { error: 'GATEWAY_UNAVAILABLE' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const database = db();
  const config = env();
  return handleWebhookRequest(request, {
    db: database,
    gateway: gateways.stripe,
    scheduleOutbox: () => {
      after(async () => {
        try {
          const mailer = createSmtpMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM });
          const handlers = createOutboxHandlers({
            db: database, mailer, gateways, siteUrl: config.SITE_URL, verifySecret: config.TICKET_SECRET,
          });
          await runOutbox(database, handlers, {
            limit: 10,
            secretsToRedact: [
              config.DATABASE_URL, config.SMTP_URL, config.TICKET_SECRET, config.PAYMENT_SIMULATOR_SECRET,
              config.JOBS_SECRET, config.STRIPE_SECRET_KEY ?? '', config.STRIPE_WEBHOOK_SECRET ?? '',
            ],
          });
        } catch (err) {
          console.error('Background outbox run failed (stripe):', err instanceof Error ? err.name : 'UnknownError');
        }
      });
    },
  });
}
