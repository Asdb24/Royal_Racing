'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedHref, localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import { previewTransferByToken } from '@/modules/tickets';
import { callAuthApi } from '../(account)/_actions/auth-bridge';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import type { TransferFormState } from './transfer-action-types';
import { mapTransferErrorKey, scheduleTransferOutbox } from './transfer-error-map';
import { processAcceptTransfer, processDeclineTransfer } from './transfer-processors';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

async function resolveErrorEmailPlaceholder(
  database: ReturnType<typeof db>,
  token: string,
  viewer: { id: string; email: string; emailVerified: boolean; isDemo?: boolean },
): Promise<string> {
  const preview = await previewTransferByToken(database, token, viewer);
  return preview?.toEmailMasked ?? viewer.email;
}

export async function acceptTransferAction(
  prevState: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const token = String(formData.get('token') ?? '').trim();
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, `/tickets/transfer/${encodeURIComponent(token)}`),
      ),
    );
  }
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const result = await processAcceptTransfer(database, { actorId: viewer.id, token });
  if (result.ok) {
    scheduleTransferOutbox('transfer-accept');
    revalidatePath(localizedPath(locale, '/tickets'));
    redirect(localizedHref(locale, '/tickets?transfer=accepted'));
  }
  const emailHint =
    result.error === 'EMAIL_MISMATCH'
      ? await resolveErrorEmailPlaceholder(database, token, viewer)
      : '';
  const msg = t(`error.${mapTransferErrorKey(result.error)}`, { email: emailHint });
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

export async function declineTransferAction(
  prevState: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const token = String(formData.get('token') ?? '').trim();
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, `/tickets/transfer/${encodeURIComponent(token)}`),
      ),
    );
  }
  const t = await getTranslations({ locale, namespace: 'transfer' });
  const result = await processDeclineTransfer(database, { actorId: viewer.id, token });
  if (result.ok) {
    scheduleTransferOutbox('transfer-decline');
    revalidatePath(localizedPath(locale, '/tickets'));
    return {
      status: 'success',
      attemptId: prevState.attemptId + 1,
      message: t('successDeclined'),
      errorCode: null,
      errors: [],
      fieldErrors: {},
      values: {},
      resultKind: 'declined',
    };
  }
  const emailHint =
    result.error === 'EMAIL_MISMATCH'
      ? await resolveErrorEmailPlaceholder(database, token, viewer)
      : '';
  const msg = t(`error.${mapTransferErrorKey(result.error)}`, { email: emailHint });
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

export async function switchAccountForTransferAction(formData: FormData): Promise<void> {
  const locale = resolveLocale(formData.get('locale'));
  const token = String(formData.get('token') ?? '').trim();
  const res = await callAuthApi('/sign-out', { method: 'POST', body: {} });
  if (res.status !== 200) {
    redirect(
      localizedHref(
        locale,
        `/tickets/transfer/${encodeURIComponent(token)}?switchError=1`,
      ),
    );
  }
  redirect(
    buildSignInRedirect(
      locale,
      localizedPath(locale, `/tickets/transfer/${encodeURIComponent(token)}`),
    ),
  );
}
