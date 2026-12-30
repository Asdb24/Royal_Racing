import path from 'node:path';
import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env, resolveBallotMasterSecrets } from '@/env';
import { enqueueRaceAlertFanout } from '@/modules/alerts';
import {
  drawDueLotteries,
  finalizeExpiredLotteries,
  openScheduledLotteries,
} from '@/modules/ballot';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { collectSecretsToRedact } from '@/modules/outbox';
import { buildPaymentGateways, reconcileCancelledRaceDay } from '@/modules/payments';
import { expireResaleListings } from '@/modules/resale';
import { advanceAllWaitlists } from '@/modules/waitlist';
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
    authSecret: config.AUTH_SECRET,
  });
  const ballotMasterSecrets = resolveBallotMasterSecrets(config);
  return handleJobsRequest(request, {
    db: database,
    secret: config.JOBS_SECRET,
    demoMode: config.DEMO_MODE,
    dataDir: path.resolve(process.cwd(), 'data'),
    jobsDeps: {
      handlers,
      ballotJobs: {
        openScheduledLotteries: () => openScheduledLotteries(database),
        drawDueLotteries: (opts) => drawDueLotteries(database, ballotMasterSecrets, 20, opts),
        finalizeExpiredLotteries: (opts) => finalizeExpiredLotteries(database, 50, opts),
      },
      onGeneralSaleOpened: (tdb, input) =>
        enqueueRaceAlertFanout(tdb, {
          event: 'on_sale',
          raceDayId: input.raceDayId,
          version: input.version,
          dedupeSuffix: input.dedupeSuffix,
          actorIsDemo: input.actorIsDemo,
        }),
      waitlistJobs: {
        advanceAllWaitlists: () => advanceAllWaitlists(database),
      },
      resaleJobs: {
        expireResaleListings: () => expireResaleListings(database),
      },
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
