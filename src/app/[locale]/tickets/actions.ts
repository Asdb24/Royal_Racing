'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { collectSecretsToRedact, runOutbox } from '@/modules/outbox';
import { buildPaymentGateways } from '@/modules/payments';
import {
  cancelTicket,
  listTickets,
  type CancelTicketError,
} from '@/modules/tickets';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import type { CancelTicketActionState } from './action-types';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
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
        'Background outbox run failed (cancel):',
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  });
}

function mapCancelErrorKey(
  code: CancelTicketError,
):
  | 'errorAlreadyCancelled'
  | 'errorAlreadyUsed'
  | 'errorTooLate'
  | 'errorRaceDayCancelled'
  | 'errorTicketTransferred'
  | 'errorTransferPending'
  | 'errorTicketOnResale'
  | 'errorLastTicketWithAddOns'
  | 'errorBundleMustCancelWhole'
  | 'errorNotFound'
  | 'errorGeneric' {
  switch (code) {
    case 'ALREADY_CANCELLED':
      return 'errorAlreadyCancelled';
    case 'ALREADY_USED':
      return 'errorAlreadyUsed';
    case 'TOO_LATE':
      return 'errorTooLate';
    case 'RACE_DAY_CANCELLED':
      return 'errorRaceDayCancelled';
    case 'TICKET_TRANSFERRED':
      return 'errorTicketTransferred';
    case 'TRANSFER_PENDING':
      return 'errorTransferPending';
    case 'TICKET_ON_RESALE':
      return 'errorTicketOnResale';
    case 'LAST_TICKET_WITH_ADD_ONS':
      return 'errorLastTicketWithAddOns';
    case 'BUNDLE_MUST_CANCEL_WHOLE':
      return 'errorBundleMustCancelWhole';
    case 'NOT_FOUND':
      return 'errorNotFound';
    default:
      return 'errorGeneric';
  }
}

async function handleCancelError(
  database: ReturnType<typeof db>,
  userId: string,
  ticketCode: string,
  error: CancelTicketError,
  t: (key: ReturnType<typeof mapCancelErrorKey>) => string,
): Promise<CancelTicketActionState> {
  if (error === 'AMOUNT_CHANGED') {
    const latest = await listTickets(database, userId, { ticketSecret: env().TICKET_SECRET });
    const refreshed = latest.find((item) => item.code === ticketCode);
    return {
      status: 'amount_changed',
      ticketCode,
      errorCode: 'AMOUNT_CHANGED',
      message: null,
      refundMinor: null,
      updatedQuote: refreshed?.refundQuote ?? { allowed: false },
    };
  }
  return {
    status: 'error',
    ticketCode,
    errorCode: error,
    message: t(mapCancelErrorKey(error)),
    refundMinor: null,
    updatedQuote: null,
  };
}

function parseCancelInputs(formData: FormData): {
  ticketCode: string;
  expectedAmountMinor: number | null;
} {
  const ticketCode = String(formData.get('ticketCode') ?? '').trim();
  const rawExpected = String(formData.get('expectedAmountMinor') ?? '').trim();
  if (!/^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$/.test(ticketCode) || !/^\d+$/.test(rawExpected)) {
    return { ticketCode, expectedAmountMinor: null };
  }
  const num = Number(rawExpected);
  return {
    ticketCode,
    expectedAmountMinor: Number.isSafeInteger(num) && num >= 0 ? num : null,
  };
}

export async function cancelTicketAction(
  _prevState: CancelTicketActionState,
  formData: FormData,
): Promise<CancelTicketActionState> {
  const locale = resolveLocale(formData.get('locale'));
  const { ticketCode, expectedAmountMinor } = parseCancelInputs(formData);
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(buildSignInRedirect(locale, localizedPath(locale, '/tickets')));
  }
  const t = await getTranslations({ locale, namespace: 'tickets.cancelDialog' });
  if (expectedAmountMinor === null) {
    return {
      status: 'error',
      ticketCode,
      errorCode: 'INVALID_INPUT',
      message: t('errorGeneric'),
      refundMinor: null,
      updatedQuote: null,
    };
  }
  const result = await cancelTicket(database, { userId: viewer.id, ticketCode, expectedAmountMinor });
  if (result.ok) {
    scheduleOutboxAfterCancel();
    revalidatePath(localizedPath(locale, '/tickets'));
    return {
      status: 'success',
      ticketCode,
      errorCode: null,
      message: null,
      refundMinor: result.value.refundMinor,
      updatedQuote: null,
    };
  }
  return handleCancelError(database, viewer.id, ticketCode, result.error, t);
}
