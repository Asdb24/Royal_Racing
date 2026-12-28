import { toNextJsHandler } from 'better-auth/next-js';
import { after } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { createAuth } from '@/modules/identity';
import { createSmtpMailer } from '@/modules/mail';

export const dynamic = 'force-dynamic';

let cachedHandler: ReturnType<typeof toNextJsHandler> | undefined;

function getHandler(): ReturnType<typeof toNextJsHandler> {
  if (!cachedHandler) {
    const config = env();
    const auth = createAuth({
      db: db(),
      mailer: createSmtpMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM }),
      background: (work) => {
        after(() => work);
      },
      secret: config.AUTH_SECRET,
      siteUrl: config.SITE_URL,
      trustedProxies: config.TRUSTED_PROXIES,
    });
    cachedHandler = toNextJsHandler(auth);
  }
  return cachedHandler;
}

export async function GET(request: Request): Promise<Response> {
  return getHandler().GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return getHandler().POST(request);
}
