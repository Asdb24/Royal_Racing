'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { after } from 'next/server';
import { hasLocale } from 'next-intl';
import { db, type Db } from '@/db/client';
import { env } from '@/env';
import { localizedHref, localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { collectSecretsToRedact, runOutbox } from '@/modules/outbox';
import { buildPaymentGateways } from '@/modules/payments';
import { cancelTicket, type CancelTicketError } from '@/modules/tickets';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import { isValidTicketCode } from './cancel-page-data';

export type CancelFormOutcome =
  | { kind: 'not_found' }
  | { kind: 'success'; path: string }
  | { kind: 'redirect'; path: string };

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function parseExpectedMinor(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num >= 0 ? num : null;
}

function scheduleOutboxAfterCancel(): void {
  const database = db();
  const config = env();
  const gateways = buildPaymentGateways();
  after(async () => {
    try {
      const mailer = createSmtpMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM });
      const handlers = createOutboxHandlers({
        db: database,
        mailer,
        gateways,
        siteUrl: config.SITE_URL,
        verifySecret: config.TICKET_SECRET,
        authSecret: config.AUTH_SECRET,
      });
      await runOutbox(database, handlers, {
        limit: 10,
        secretsToRedact: collectSecretsToRedact(config),
      });
    } catch (err) {
      console.error(
        'Background outbox run failed (cancel-page):',
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  });
}

function buildCancelRedirect(
  ticketCode: string,
  error: CancelTicketError,
): string {
  const base = `/tickets/${encodeURIComponent(ticketCode)}/cancel`;
  if (error === 'AMOUNT_CHANGED') {
    return `${base}?changed=1`;
  }
  return `${base}?error=${encodeURIComponent(error)}`;
}

export async function processCancelTicketForm(input: {
  db: Db;
  userId: string;
  locale: Locale;
  ticketCode: string;
  expectedAmountMinor: string;
}): Promise<CancelFormOutcome> {
  const code = input.ticketCode.trim();
  if (!isValidTicketCode(code)) return { kind: 'not_found' };
  const expected = parseExpectedMinor(input.expectedAmountMinor.trim());
  if (expected === null) {
    return { kind: 'redirect', path: `/tickets/${encodeURIComponent(code)}/cancel?error=INVALID_INPUT` };
  }
  const result = await cancelTicket(input.db, {
    userId: input.userId,
    ticketCode: code,
    expectedAmountMinor: expected,
  });
  if (result.ok) {
    return {
      kind: 'success',
      path: `/tickets?cancelled=${encodeURIComponent(code)}`,
    };
  }
  if (result.error === 'NOT_FOUND') return { kind: 'not_found' };
  return {
    kind: 'redirect',
    path: buildCancelRedirect(code, result.error),
  };
}

export async function cancelTicketFormAction(formData: FormData): Promise<void> {
  const locale = resolveLocale(formData.get('locale'));
  const ticketCode = String(formData.get('ticketCode') ?? '').trim();
  const expectedAmountMinor = String(formData.get('expectedAmountMinor') ?? '').trim();
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    const nextPath = isValidTicketCode(ticketCode)
      ? localizedPath(locale, `/tickets/${encodeURIComponent(ticketCode)}/cancel`)
      : localizedPath(locale, '/tickets');
    redirect(buildSignInRedirect(locale, nextPath));
  }

  const outcome = await processCancelTicketForm({
    db: database,
    userId: viewer.id,
    locale,
    ticketCode,
    expectedAmountMinor,
  });
  if (outcome.kind === 'not_found') notFound();
  if (outcome.kind === 'success') {
    scheduleOutboxAfterCancel();
    revalidatePath(localizedPath(locale, '/tickets'));
  }
  redirect(localizedHref(locale, outcome.path));
}
