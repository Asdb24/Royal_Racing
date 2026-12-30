'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { createOutboxHandlers, createSmtpMailer } from '@/modules/mail';
import { collectSecretsToRedact, runOutbox } from '@/modules/outbox';
import { buildPaymentGateways } from '@/modules/payments';
import {
  cancelPackageOrder,
  quotePackageOrderCancel,
  type CancelPackageError,
} from '@/modules/tickets';
import { buildSignInRedirect } from '../(account)/_actions/next-target';

export type CancelPackageActionState = {
  status: 'idle' | 'success' | 'error' | 'amount_changed';
  orderCode: string | null;
  errorCode: CancelPackageError | 'INVALID_INPUT' | null;
  refundMinor: number | null;
  updatedRefundMinor: number | null;
  updatedBps?: number | null;
};

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function scheduleOutboxAfterPackageCancel(): void {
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
        'Background outbox run failed (cancel-package):',
        err instanceof Error ? err.name : 'UnknownError',
      );
    }
  });
}

export async function cancelPackageOrderAction(
  _prevState: CancelPackageActionState,
  formData: FormData,
): Promise<CancelPackageActionState> {
  const locale = resolveLocale(formData.get('locale'));
  const orderCode = String(formData.get('orderCode') ?? '').trim().toUpperCase();
  const rawExpected = String(formData.get('expectedAmountMinor') ?? '').trim();
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(buildSignInRedirect(locale, localizedPath(locale, '/tickets')));
  }
  if (!/^RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(orderCode) || !/^\d+$/.test(rawExpected)) {
    return { status: 'error', orderCode, errorCode: 'INVALID_INPUT', refundMinor: null, updatedRefundMinor: null };
  }
  const expectedAmountMinor = Number(rawExpected);
  if (!Number.isSafeInteger(expectedAmountMinor) || expectedAmountMinor < 0) {
    return { status: 'error', orderCode, errorCode: 'INVALID_INPUT', refundMinor: null, updatedRefundMinor: null };
  }

  const res = await cancelPackageOrder(database, { userId: viewer.id, orderCode, expectedAmountMinor });
  if (res.ok) {
    scheduleOutboxAfterPackageCancel();
    revalidatePath(localizedPath(locale, '/tickets'));
    revalidatePath(localizedPath(locale, `/orders/${orderCode}`));
    return {
      status: 'success',
      orderCode,
      errorCode: null,
      refundMinor: res.value.refundMinor,
      updatedRefundMinor: null,
    };
  }
  if (res.error === 'AMOUNT_CHANGED') {
    const refreshed = await quotePackageOrderCancel(database, { userId: viewer.id, orderCode });
    return {
      status: 'amount_changed',
      orderCode,
      errorCode: 'AMOUNT_CHANGED',
      refundMinor: null,
      updatedRefundMinor: refreshed.ok ? refreshed.value.refundMinor : null,
      updatedBps: refreshed.ok ? refreshed.value.bps : null,
    };
  }
  return { status: 'error', orderCode, errorCode: res.error, refundMinor: null, updatedRefundMinor: null };
}
