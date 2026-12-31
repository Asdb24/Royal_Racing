'use server';

import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env, isDemoMode } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { logEvent } from '@/lib/logger';
import { getViewer, safeNext, type Locale } from '@/modules/identity';
import { signInDemoRole, type DemoRole, type DemoSignInError } from '@/modules/demo';
import { resolveClientIpFromXff } from '@/security/trusted-proxies';
import { callAuthApi } from './auth-bridge';
import { isNextAllowedForDemoRole } from './demo-next';
import { resolvePostAuthPath } from './next-target';
import { readFormString, readLocale } from './types';

export interface DemoActionState {
  status: 'idle' | 'error';
  error: DemoSignInError | 'INVALID_ORIGIN' | 'CONFIRM_REPLACE_REQUIRED' | null;
  message: string;
}

const DEFAULT_REDIRECT: Record<DemoRole, string> = {
  customer: '/season',
  gate: '/gate',
  admin: '/admin',
};

function isSameOriginHeader(origin: string | null, siteUrl: string): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(siteUrl).origin;
  } catch {
    return false;
  }
}

function resolveDemoRedirect(role: DemoRole, rawNext: string, locale: Locale): string {
  const cleaned = safeNext(rawNext);
  if (cleaned === '/' || !rawNext.trim() || !isNextAllowedForDemoRole(role, cleaned)) {
    return localizedPath(locale, DEFAULT_REDIRECT[role]);
  }
  return resolvePostAuthPath(cleaned, locale);
}

/** The new cookie hides the old session in this browser, so end it instead of leaving it open. */
async function endPreviousSession(): Promise<void> {
  try {
    const { status } = await callAuthApi('/sign-out', { method: 'POST', body: {} });
    if (status >= 300) logEvent('warn', 'demo.previous_sign_out_failed', { status });
  } catch (err) {
    logEvent('warn', 'demo.previous_sign_out_failed', { errorName: err instanceof Error ? err.name : 'UnknownError' });
  }
}

export async function demoSignInAction(
  _prev: DemoActionState,
  formData: FormData,
): Promise<DemoActionState> {
  if (!isDemoMode()) {
    notFound();
  }
  const config = env();
  const locale = readLocale(formData);
  const t = await getTranslations({ locale, namespace: 'demo' });
  const incoming = await headers();
  if (!isSameOriginHeader(incoming.get('origin'), config.SITE_URL)) {
    return { status: 'error', error: 'INVALID_ORIGIN', message: t('errors.INVALID_ORIGIN') };
  }

  const currentViewer = await getViewer(db(), incoming);
  if (currentViewer && !currentViewer.isDemo && readFormString(formData, 'confirmReplace') !== 'yes') {
    return {
      status: 'error',
      error: 'CONFIRM_REPLACE_REQUIRED',
      message: t('errors.CONFIRM_REPLACE_REQUIRED'),
    };
  }

  const role = readFormString(formData, 'role').trim();
  const rawNext = readFormString(formData, 'next');
  const clientIp =
    config.TRUSTED_PROXIES.length > 0
      ? resolveClientIpFromXff(incoming.get('x-forwarded-for'), config.TRUSTED_PROXIES)
      : 'direct';

  const result = await signInDemoRole(db(), {
    demoMode: config.DEMO_MODE,
    role,
    locale,
    authSecret: config.AUTH_SECRET,
    siteUrl: config.SITE_URL,
    clientIp,
    trustedProxiesConfigured: config.TRUSTED_PROXIES.length > 0,
    userAgent: incoming.get('user-agent'),
    replacingDemoUserId: currentViewer?.isDemo ? currentViewer.id : null,
  });

  if (!result.ok) {
    return {
      status: 'error',
      error: result.error,
      message: t(`errors.${result.error}`),
    };
  }

  if (currentViewer && !currentViewer.isDemo) await endPreviousSession();

  const cookieStore = await cookies();
  cookieStore.set(result.value.cookieName, result.value.rawSignedCookieValue, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: result.value.cookieSecure,
    maxAge: result.value.maxAgeSeconds,
  });

  redirect(resolveDemoRedirect(result.value.role, rawNext, locale));
}
