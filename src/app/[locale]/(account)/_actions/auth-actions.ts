'use server';

import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { handleDuplicateSignUp } from '@/modules/identity';
import { createSmtpMailer } from '@/modules/mail';
import { callAuthApi } from './auth-bridge';
import { buildVerifyCallbackUrl, resolvePostAuthPath } from './next-target';
import {
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  isValidEmail,
  makeErrorState,
  makeSuccessState,
  normalizeEmail,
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

function collectPasswordErrors(
  password: string,
  fieldId: string,
  tErr: Awaited<ReturnType<typeof getTranslations<'account.errors'>>>,
): FormFieldError[] {
  if (password.length === 0) return [{ fieldId, message: tErr('passwordRequired') }];
  if (password.length < MIN_PASSWORD_LENGTH) return [{ fieldId, message: tErr('passwordTooShort') }];
  if (password.length > MAX_PASSWORD_LENGTH) return [{ fieldId, message: tErr('passwordTooLong') }];
  return [];
}

function redirectToVerify(locale: ReturnType<typeof readLocale>, rawNext: string): never {
  const params = new URLSearchParams({ sent: '1' });
  if (rawNext) params.set('next', resolvePostAuthPath(rawNext, locale));
  redirect(`${localizedPath(locale, '/verify')}?${params.toString()}`);
}

function rateLimitedState(
  prev: AccountActionState,
  tErr: Awaited<ReturnType<typeof getTranslations<'account.errors'>>>,
  retryAfterSeconds: number | null,
  values?: AccountActionState['values'],
): AccountActionState {
  return makeErrorState(prev, [{ message: tErr('rateLimited', { seconds: retryAfterSeconds ?? 60 }) }], values);
}

export async function signInAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const rawEmail = readFormString(formData, 'email');
  const email = normalizeEmail(rawEmail);
  const password = readFormString(formData, 'password');
  const rawNext = readFormString(formData, 'next');
  const values = { email: rawEmail.trim() };

  const errors: FormFieldError[] = [];
  if (!email) errors.push({ fieldId: 'signin-email', message: tErr('emailRequired') });
  else if (!isValidEmail(email)) errors.push({ fieldId: 'signin-email', message: tErr('emailInvalid') });
  if (!password) errors.push({ fieldId: 'signin-password', message: tErr('passwordRequired') });
  if (errors.length > 0) return makeErrorState(prev, errors, values);

  const res = await callAuthApi('/sign-in/email', { method: 'POST', body: { email, password } });
  if (res.status === 200) redirect(resolvePostAuthPath(rawNext, locale));
  if (res.status === 429) return rateLimitedState(prev, tErr, res.retryAfterSeconds, values);
  if (res.status === 403 && readErrorCode(res.data) === 'EMAIL_NOT_VERIFIED') {
    return makeErrorState(prev, [{ message: tErr('emailNotVerified') }], values, email);
  }
  if (res.status === 400 && readErrorCode(res.data) === 'PASSWORD_TOO_LONG') {
    return makeErrorState(prev, [{ fieldId: 'signin-password', message: tErr('passwordTooLong') }], values);
  }
  return makeErrorState(prev, [{ message: tErr('invalidCredentials') }], values);
}

export async function signUpAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const rawName = readFormString(formData, 'name');
  const name = rawName.trim();
  const rawEmail = readFormString(formData, 'email');
  const email = normalizeEmail(rawEmail);
  const password = readFormString(formData, 'password');
  const rawNext = readFormString(formData, 'next');
  const values = { name: rawName, email: rawEmail.trim() };

  const errors: FormFieldError[] = [];
  if (!name) errors.push({ fieldId: 'signup-name', message: tErr('nameRequired') });
  else if ([...name].length > MAX_NAME_LENGTH) errors.push({ fieldId: 'signup-name', message: tErr('nameTooLong') });
  if (!email) errors.push({ fieldId: 'signup-email', message: tErr('emailRequired') });
  else if (!isValidEmail(email)) errors.push({ fieldId: 'signup-email', message: tErr('emailInvalid') });
  errors.push(...collectPasswordErrors(password, 'signup-password', tErr));
  if (errors.length > 0) return makeErrorState(prev, errors, values);

  const res = await callAuthApi('/sign-up/email', {
    method: 'POST',
    body: { name, email, password, locale, callbackURL: buildVerifyCallbackUrl(locale, rawNext) },
  });
  if (res.status === 200) redirectToVerify(locale, rawNext);
  const errorCode = readErrorCode(res.data);
  if ((res.status === 400 || res.status === 422) && errorCode?.startsWith('USER_ALREADY_EXISTS')) {
    const cfg = env();
    await handleDuplicateSignUp(
      db(),
      { mailer: createSmtpMailer({ smtpUrl: cfg.SMTP_URL, from: cfg.MAIL_FROM }), background: (work) => after(() => work) },
      { email, password, siteUrl: cfg.SITE_URL },
    );
    redirectToVerify(locale, rawNext);
  }
  if (res.status === 429) return rateLimitedState(prev, tErr, res.retryAfterSeconds, values);
  return makeErrorState(prev, [{ message: tErr('genericError') }], values);
}

export async function resendVerificationAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const tVerify = await getTranslations({ locale, namespace: 'account.verify' });
  const rawEmail = readFormString(formData, 'email');
  const email = normalizeEmail(rawEmail);
  const rawNext = readFormString(formData, 'next');
  const values = { email: rawEmail.trim() };

  if (!email) return makeErrorState(prev, [{ fieldId: 'verify-email', message: tErr('emailRequired') }], values);
  if (!isValidEmail(email)) return makeErrorState(prev, [{ fieldId: 'verify-email', message: tErr('emailInvalid') }], values);

  const res = await callAuthApi('/send-verification-email', {
    method: 'POST',
    body: { email, callbackURL: buildVerifyCallbackUrl(locale, rawNext) },
  });
  if (res.status === 429) return rateLimitedState(prev, tErr, res.retryAfterSeconds, values);
  if (res.status >= 500) return makeErrorState(prev, [{ message: tErr('genericError') }], values);
  return makeSuccessState(prev, tVerify('resendSuccess'), values);
}

export async function forgotPasswordAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const tForgot = await getTranslations({ locale, namespace: 'account.forgot' });
  const rawEmail = readFormString(formData, 'email');
  const email = normalizeEmail(rawEmail);
  const values = { email: rawEmail.trim() };

  if (!email) return makeErrorState(prev, [{ fieldId: 'forgot-email', message: tErr('emailRequired') }], values);
  if (!isValidEmail(email)) return makeErrorState(prev, [{ fieldId: 'forgot-email', message: tErr('emailInvalid') }], values);

  const res = await callAuthApi('/request-password-reset', {
    method: 'POST',
    body: { email, redirectTo: `${env().SITE_URL}${localizedPath(locale, '/reset')}` },
  });
  if (res.status === 429) return rateLimitedState(prev, tErr, res.retryAfterSeconds, values);
  if (res.status >= 500) return makeErrorState(prev, [{ message: tErr('genericError') }], values);
  return makeSuccessState(prev, tForgot('sentBody'), values);
}

export async function resetPasswordAction(
  prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const locale = readLocale(formData);
  const tErr = await getTranslations({ locale, namespace: 'account.errors' });
  const token = readFormString(formData, 'token').trim();
  const newPassword = readFormString(formData, 'newPassword');

  if (!token) return makeErrorState(prev, [{ message: tErr('invalidToken') }]);
  const pwErrors = collectPasswordErrors(newPassword, 'reset-password', tErr);
  if (pwErrors.length > 0) return makeErrorState(prev, pwErrors);

  const res = await callAuthApi('/reset-password', { method: 'POST', body: { token, newPassword } });
  if (res.status === 200) redirect(`${localizedPath(locale, '/sign-in')}?reset=1`);
  if (res.status === 429) return rateLimitedState(prev, tErr, res.retryAfterSeconds);
  return makeErrorState(prev, [{ message: tErr('invalidToken') }]);
}
