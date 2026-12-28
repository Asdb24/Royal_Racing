import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { runJobs, type RunJobsDeps } from '@/modules/outbox';
import { buildPaymentGateways, cancelRaceDay } from '@/modules/payments';
import type { Db } from '@/db/client';

export const dynamic = 'force-dynamic';

function bearerMatches(expected: string, headerValue: string | null): boolean {
  if (!expected || !headerValue) return false;
  const match = /^Bearer (\S+)$/.exec(headerValue);
  const provided = match?.[1];
  if (!provided) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export async function handleJobsRequest(
  request: Request,
  deps: { db: Db; secret: string; jobsDeps: RunJobsDeps },
): Promise<NextResponse> {
  if (!bearerMatches(deps.secret, request.headers.get('authorization'))) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const result = await runJobs(deps.db, deps.jobsDeps);
  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}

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
