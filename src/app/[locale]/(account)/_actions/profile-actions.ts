'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { callAuthApi } from './auth-bridge';
import { buildSignInRedirect } from './next-target';
import {
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  makeErrorState,
  makeSuccessState,
  readFormString,
  readLocale,
  type AccountActionState,
  type FormFieldError,
} from './types';

function readErrorCode(data: unknown): string | undefined {
  if (data && typeof data === 'object' && 'code' in data) {
    const code = (data as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function redirectIfExpired(status: number, locale: Locale, anchor: string): void {
  if (status === 401) {
    redirect(buildSignInRedirect(locale, `${localizedPath(locale, '/account')}#${anchor}`, 'session-expired'));
  }
}

export async function updateProfileAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const tProfile = await getTranslations({ locale, namespace: 'account.profile' });
  const rawName = readFormString(formData, 'name');
  const name = rawName.trim();
  const rawMailLocale = readFormString(formData, 'mailLocale');
  const mailLocale = hasLocale(routing.locales, rawMailLocale) ? rawMailLocale : locale;
  const values = { name: rawName, mailLocale };

  if (!name) return makeErrorState(prev, [{ fieldId: 'profile-name', message: tErr('nameRequired') }], values);
  if ([...name].length > MAX_NAME_LENGTH) {
    return makeErrorState(prev, [{ fieldId: 'profile-name', message: tErr('nameTooLong') }], values);
  }

  const res = await callAuthApi('/update-user', { method: 'POST', body: { name, locale: mailLocale } });
  redirectIfExpired(res.status, locale, 'profile');

  if (res.status === 200) {
    revalidatePath(localizedPath(locale, '/account'));
    return makeSuccessState(prev, tProfile('profileSaved'), { name, mailLocale });
  }
  if (res.status === 429) {
    return makeErrorState(prev, [{ message: tErr('rateLimited', { seconds: res.retryAfterSeconds ?? 60 }) }], values);
  }
  return makeErrorState(prev, [{ message: tErr('genericError') }], values);
}

export async function changePasswordAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const tProfile = await getTranslations({ locale, namespace: 'account.profile' });
  const currentPassword = readFormString(formData, 'currentPassword');
  const newPassword = readFormString(formData, 'newPassword');
  const revokeOtherSessions = formData.get('revokeOtherSessions') === 'on';
  const values = { revokeOtherSessions: revokeOtherSessions ? '1' : '0' };

  const errors: FormFieldError[] = [];
  if (!currentPassword) errors.push({ fieldId: 'current-password', message: tErr('passwordRequired') });
  if (!newPassword) errors.push({ fieldId: 'new-password', message: tErr('passwordRequired') });
  else if (newPassword.length < MIN_PASSWORD_LENGTH) errors.push({ fieldId: 'new-password', message: tErr('passwordTooShort') });
  else if (newPassword.length > MAX_PASSWORD_LENGTH) errors.push({ fieldId: 'new-password', message: tErr('passwordTooLong') });
  if (errors.length > 0) return makeErrorState(prev, errors, values);

  const res = await callAuthApi('/change-password', {
    method: 'POST',
    body: { currentPassword, newPassword, revokeOtherSessions },
  });
  redirectIfExpired(res.status, locale, 'password');

  if (res.status === 200) {
    if (revokeOtherSessions) redirect(`${localizedPath(locale, '/account')}?passwordChanged=1#password`);
    revalidatePath(localizedPath(locale, '/account'));
    return makeSuccessState(prev, tProfile('passwordChanged'), values);
  }
  if (res.status === 429) {
    return makeErrorState(prev, [{ message: tErr('rateLimited', { seconds: res.retryAfterSeconds ?? 60 }) }], values);
  }
  if (res.status === 400 && readErrorCode(res.data) === 'INVALID_PASSWORD') {
    return makeErrorState(prev, [{ fieldId: 'current-password', message: tErr('invalidCurrentPassword') }], values);
  }
  if (res.status === 400 && readErrorCode(res.data) === 'PASSWORD_TOO_LONG') {
    return makeErrorState(prev, [{ fieldId: 'new-password', message: tErr('passwordTooLong') }], values);
  }
  return makeErrorState(prev, [{ message: tErr('genericError') }], values);
}

export async function revokeSessionAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const tProfile = await getTranslations({ locale, namespace: 'account.profile' });
  const sessionId = readFormString(formData, 'sessionId').trim();
  const isCurrent = readFormString(formData, 'isCurrent') === '1';

  if (isCurrent) {
    await callAuthApi('/sign-out', { method: 'POST', body: {} });
    redirect(localizedPath(locale, '/sign-in'));
  }
  if (!sessionId) return makeErrorState(prev, [{ message: tErr('genericError') }]);

  const listRes = await callAuthApi('/list-sessions', { method: 'GET' });
  redirectIfExpired(listRes.status, locale, 'devices');
  if (listRes.status !== 200 || !Array.isArray(listRes.data)) {
    return makeErrorState(prev, [{ message: tErr('genericError') }]);
  }
  const match = (listRes.data as Array<{ id?: unknown; token?: unknown }>).find((s) => s.id === sessionId);
  if (!match || typeof match.token !== 'string') {
    revalidatePath(localizedPath(locale, '/account'));
    return makeSuccessState(prev, tProfile('sessionRevoked'));
  }

  const res = await callAuthApi('/revoke-session', { method: 'POST', body: { token: match.token } });
  redirectIfExpired(res.status, locale, 'devices');

  if (res.status === 200) {
    revalidatePath(localizedPath(locale, '/account'));
    return makeSuccessState(prev, tProfile('sessionRevoked'));
  }
  if (res.status === 429) {
    return makeErrorState(prev, [{ message: tErr('rateLimited', { seconds: res.retryAfterSeconds ?? 60 }) }]);
  }
  return makeErrorState(prev, [{ message: tErr('genericError') }]);
}

export async function signOutAction(formData: FormData): Promise<void> {
  const locale = readLocale(formData);
  await callAuthApi('/sign-out', { method: 'POST', body: {} });
  redirect(localizedPath(locale, '/'));
}

export async function deleteAccountAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const password = readFormString(formData, 'password');
  const confirmed = formData.get('confirmDelete') === 'on';
  const values = { confirmDelete: confirmed ? '1' : '0' };

  const errors: FormFieldError[] = [];
  if (!password) errors.push({ fieldId: 'delete-password', message: tErr('passwordRequired') });
  else if (password.length > MAX_PASSWORD_LENGTH) {
    errors.push({ fieldId: 'delete-password', message: tErr('passwordTooLong') });
  }
  if (!confirmed) errors.push({ fieldId: 'delete-confirm', message: tErr('deleteConfirmRequired') });
  if (errors.length > 0) return makeErrorState(prev, errors, values);

  const res = await callAuthApi('/delete-user', { method: 'POST', body: { password } });
  if (res.status === 200) redirect(`${localizedPath(locale, '/sign-in')}?deleted=1`);
  if (res.status === 429) {
    return makeErrorState(prev, [{ message: tErr('rateLimited', { seconds: res.retryAfterSeconds ?? 60 }) }], values);
  }
  const code = readErrorCode(res.data);
  if (res.status === 400 && code === 'INVALID_PASSWORD') {
    return makeErrorState(prev, [{ fieldId: 'delete-password', message: tErr('invalidCurrentPassword') }], values);
  }
  if (res.status === 400 && code === 'PASSWORD_TOO_LONG') {
    return makeErrorState(prev, [{ fieldId: 'delete-password', message: tErr('passwordTooLong') }], values);
  }
  if (res.status === 401) {
    const sessionCheck = await callAuthApi('/get-session', { method: 'GET' });
    if (sessionCheck.status !== 200 || !sessionCheck.data) redirectIfExpired(401, locale, 'delete-account');
    return makeErrorState(prev, [{ fieldId: 'delete-password', message: tErr('invalidCurrentPassword') }], values);
  }
  return makeErrorState(prev, [{ message: tErr('genericError') }], values);
}
