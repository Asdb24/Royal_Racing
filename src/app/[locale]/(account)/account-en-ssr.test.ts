import { createElement, type ComponentProps, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { resolvePostAuthPath } from './_actions/next-target';
import { buildAccountMetadata } from './account-page-data';
import { SignInForm } from '@/ui/account/sign-in-form';
import { SignUpForm } from '@/ui/account/sign-up-form';
import { ChangePasswordForm } from '@/ui/account/change-password-form';
import { DeleteAccountForm } from '@/ui/account/delete-account-form';

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));

vi.mock('@/env', () => ({
  env: () => ({ SITE_URL: 'http://127.0.0.1:3150' }),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: 'en' | 'ja' | 'vi'; namespace: string }) => {
    const messages = await loadMessages(locale);
    const parts = namespace.split('.');
    let node: unknown = messages;
    for (const part of parts) {
      node = (node as Record<string, unknown>)[part];
    }
    return (key: string) => (node as Record<string, string>)[key] ?? key;
  },
}));

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: { href: string; children?: ReactNode }) =>
    createElement('a', { href, ...props }, children),
}));

vi.mock('./_actions/auth-actions', () => ({
  signInAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  signUpAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  resendVerificationAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  forgotPasswordAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  resetPasswordAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
}));

vi.mock('./_actions/profile-actions', () => ({
  updateProfileAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  changePasswordAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  revokeSessionAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
  signOutAction: async () => undefined,
  deleteAccountAction: async () => ({ attemptId: 0, status: 'idle', errors: [], fieldErrors: {} }),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

async function renderEn(element: ReactElement): Promise<string> {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, element));
}

describe('English account SSR and metadata', () => {
  it('sets noindex metadata on all six account routes', async () => {
    const routes: Array<[string, 'account.signIn' | 'account.signUp' | 'account.verify' | 'account.forgot' | 'account.reset' | 'account.profile']> = [
      ['/sign-in', 'account.signIn'],
      ['/sign-up', 'account.signUp'],
      ['/verify', 'account.verify'],
      ['/forgot', 'account.forgot'],
      ['/reset', 'account.reset'],
      ['/account', 'account.profile'],
    ];
    for (const [pathname, ns] of routes) {
      const meta = await buildAccountMetadata('en', pathname, ns);
      expect(meta.robots, `robots on ${pathname}`).toEqual({ index: false, follow: false });
      expect(meta.alternates?.canonical, `canonical on ${pathname}`).toBe(pathname);
    }
  });

  it('renders English sign-in and sign-up forms with required autocomplete and password rules', async () => {
    const signInHtml = await renderEn(createElement(SignInForm, { nextPath: '/help#keyboard' }));
    expect(signInHtml).toContain('autoComplete="email"');
    expect(signInHtml).toContain('autoComplete="current-password"');
    expect(signInHtml).toContain('Sign in');
    expect(signInHtml).toContain('Forgot your password?');
    expect(signInHtml).toContain('Show Password');

    const signUpHtml = await renderEn(createElement(SignUpForm, { nextPath: '/race-days/x#stand-main' }));
    expect(signUpHtml).toContain('autoComplete="name"');
    expect(signUpHtml).toContain('autoComplete="email"');
    expect(signUpHtml).toContain('autoComplete="new-password"');
    expect(signUpHtml).toContain('10 to 128 characters');
    expect(signUpHtml).toContain('Create account');
  });

  it('renders English password change and account deletion forms clearly', async () => {
    const changeHtml = await renderEn(createElement(ChangePasswordForm));
    expect(changeHtml).toContain('autoComplete="current-password"');
    expect(changeHtml).toContain('autoComplete="new-password"');
    expect(changeHtml).toContain('Sign out other devices');

    const deleteHtml = await renderEn(createElement(DeleteAccountForm));
    expect(deleteHtml).toContain('Removed immediately');
    expect(deleteHtml).toContain('Kept for records');
    expect(deleteHtml).toContain('Paid invoices');
    expect(deleteHtml).toContain('id="delete-confirm"');
    expect(deleteHtml).toContain('Delete account');
  });

  it('routes post-auth fallback to localized home when next is rejected', () => {
    expect(resolvePostAuthPath('https://evil.example', 'en')).toBe('/');
    expect(resolvePostAuthPath('https://evil.example', 'ja')).toBe('/ja');
    expect(resolvePostAuthPath('//evil.example', 'vi')).toBe('/vi');
    expect(resolvePostAuthPath('/', 'ja')).toBe('/');
    expect(resolvePostAuthPath('/ja/help#help-keyboard', 'ja')).toBe('/ja/help#help-keyboard');
  });
});
