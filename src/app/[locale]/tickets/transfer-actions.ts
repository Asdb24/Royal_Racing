'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { localizedHref, localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getViewer, safeNext } from '@/modules/identity';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import {
  transferEmailInputId,
  type TransferFormState,
} from './transfer-action-types';
import {
  isRecipientEmailFieldError,
  mapTransferErrorKey,
  scheduleTransferOutbox,
} from './transfer-error-map';
import {
  processCreateTransfer,
  processRecallTransfer,
  processReturnTicket,
} from './transfer-processors';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function safeRedirectBase(raw: FormDataEntryValue | null): string | null {
  const target = safeNext(raw);
  return target === '/' ? null : target;
}

function appendTransferParam(base: string, kind: string, extraId?: string): string {
  const sep = base.includes('?') ? '&' : '?';
  const tid = extraId ? `&tid=${encodeURIComponent(extraId)}` : '';
  return `${base}${sep}transfer=${encodeURIComponent(kind)}${tid}`;
}

function safeOrderCode(raw: FormDataEntryValue | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  return /^RR[A-Z0-9]{4,20}$/.test(trimmed) ? trimmed : null;
}

function revalidateTicketAndOrder(locale: Locale, orderCode: string | null): void {
  revalidatePath(localizedPath(locale, '/tickets'));
  if (orderCode) {
    revalidatePath(localizedPath(locale, `/orders/${orderCode}`));
  }
}

export async function createTransferAction(
  prevState: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const ticketCode = String(formData.get('ticketCode') ?? '').trim();
  const toEmail = String(formData.get('toEmail') ?? '');
  const redirectBase = safeRedirectBase(formData.get('redirectTo'));
  const orderCode = safeOrderCode(formData.get('orderCode'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    const nextPath = redirectBase ?? localizedPath(locale, '/tickets');
    redirect(buildSignInRedirect(locale, nextPath));
  }
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const result = await processCreateTransfer(database, {
    actorId: viewer.id,
    ticketCode,
    toEmail,
    ticketSecret: env().TICKET_SECRET,
  });
  if (result.ok) {
    scheduleTransferOutbox('transfer-create');
    revalidateTicketAndOrder(locale, orderCode);
    if (redirectBase) {
      redirect(localizedHref(locale, appendTransferParam(redirectBase, 'sent')));
    }
    return {
      status: 'success',
      attemptId: prevState.attemptId + 1,
      message: t('successSent'),
      errorCode: null,
      errors: [],
      fieldErrors: {},
      values: {},
      resultKind: 'sent',
    };
  }
  const key = mapTransferErrorKey(result.error);
  const msg = t(`error.${key}`, { email: viewer.email });
  const isFieldError = isRecipientEmailFieldError(result.error);
  const emailInputId = transferEmailInputId(ticketCode);
  return {
    status: 'error',
    attemptId: prevState.attemptId + 1,
    message: msg,
    errorCode: result.error,
    errors: [
      isFieldError
        ? { fieldId: emailInputId, fieldLabel: t('emailLabel'), message: msg }
        : { message: msg },
    ],
    fieldErrors: isFieldError ? { [emailInputId]: msg } : {},
    values: { toEmail: result.preservedEmail },
  };
}

export async function recallTransferAction(
  prevState: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const rawId = String(formData.get('transferId') ?? '').trim();
  const transferId = /^\d+$/.test(rawId) ? Number(rawId) : 0;
  const redirectBase = safeRedirectBase(formData.get('redirectTo'));
  const orderCode = safeOrderCode(formData.get('orderCode'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(buildSignInRedirect(locale, redirectBase ?? localizedPath(locale, '/tickets')));
  }
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const result = await processRecallTransfer(database, { actorId: viewer.id, transferId });
  if (result.ok) {
    scheduleTransferOutbox('transfer-recall');
    revalidateTicketAndOrder(locale, orderCode);
    if (redirectBase) {
      redirect(localizedHref(locale, appendTransferParam(redirectBase, 'recalled', String(transferId))));
    }
    return {
      status: 'success',
      attemptId: prevState.attemptId + 1,
      message: t('successRecalled'),
      errorCode: null,
      errors: [],
      fieldErrors: {},
      values: {},
      resultKind: 'recalled',
    };
  }
  const msg = t(`error.${mapTransferErrorKey(result.error)}`, { email: viewer.email });
  return {
    status: 'error',
    attemptId: prevState.attemptId + 1,
    message: msg,
    errorCode: result.error,
    errors: [{ message: msg }],
    fieldErrors: {},
    values: {},
  };
}

export async function returnTicketAction(
  prevState: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const ticketCode = String(formData.get('ticketCode') ?? '').trim();
  const redirectBase = safeRedirectBase(formData.get('redirectTo'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(buildSignInRedirect(locale, redirectBase ?? localizedPath(locale, '/tickets')));
  }
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const result = await processReturnTicket(database, { actorId: viewer.id, ticketCode });
  if (result.ok) {
    scheduleTransferOutbox('transfer-return');
    revalidatePath(localizedPath(locale, '/tickets'));
    if (redirectBase) {
      redirect(localizedHref(locale, appendTransferParam(redirectBase, 'returned')));
    }
    return {
      status: 'success',
      attemptId: prevState.attemptId + 1,
      message: t('successReturned'),
      errorCode: null,
      errors: [],
      fieldErrors: {},
      values: {},
      resultKind: 'returned',
    };
  }
  const msg = t(`error.${mapTransferErrorKey(result.error)}`, { email: viewer.email });
  return {
    status: 'error',
    attemptId: prevState.attemptId + 1,
    message: msg,
    errorCode: result.error,
    errors: [{ message: msg }],
    fieldErrors: {},
    values: {},
  };
}
