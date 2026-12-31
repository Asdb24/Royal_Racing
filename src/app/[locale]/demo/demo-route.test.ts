import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sessions, users } from '@/db/schema';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { loadMessages } from '@/i18n/messages';
import { getSharedAuth, getViewer, registerAuthBackground } from '@/modules/identity';
import enCommon from '../../../../messages/en/common.json';
import jaCommon from '../../../../messages/ja/common.json';
import viCommon from '../../../../messages/vi/common.json';

const COMMON_MESSAGES = { en: enCommon, ja: jaCommon, vi: viCommon } as const;
const AUTH_SECRET = 'demo-route-auth-secret-0123456789abcd';
const SITE_URL = 'http://localhost:3220';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

let currentDb: Db;
let currentHeaders = new Headers({ 'user-agent': 'vitest', origin: SITE_URL });
const setCookieMock = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const notFoundMock = vi.fn(() => {
  throw new Error('NOT_FOUND');
});

function readCookieFromHeaders(hdrs: Headers, name: string): { name: string; value: string } | undefined {
  const header = hdrs.get('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const rawValue = part.slice(idx + 1).trim();
    try {
      return { name: key, value: decodeURIComponent(rawValue) };
    } catch {
      return { name: key, value: rawValue };
    }
  }
  return undefined;
}

vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return { ...actual, db: () => currentDb };
});
vi.mock('next/headers', () => ({
  headers: async () => currentHeaders,
  cookies: async () => ({
    set: setCookieMock,
    get: (name: string) => readCookieFromHeaders(currentHeaders, name),
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: redirectMock,
  notFound: notFoundMock,
}));
vi.mock('@/ui/page-transition', () => ({ PageTransition: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: { href: string; children?: ReactNode }) =>
    createElement('a', { href, ...props }, children),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: 'en' | 'ja' | 'vi'; namespace: string }) => {
    const root = COMMON_MESSAGES[locale] ?? COMMON_MESSAGES.en;
    const node = namespace.split('.').reduce<unknown>((acc, key) => (acc as Record<string, unknown>)[key], root);
    return createTranslator({ locale, messages: node as Record<string, never>, onError: (e) => { throw e; } });
  },
}));

function makeForm(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

function stubDemoEnv(enabled: boolean) {
  vi.stubEnv('DATABASE_URL', 'postgres://royal:royal@localhost:5433/royal');
  vi.stubEnv('SITE_URL', 'http://localhost:3220');
  vi.stubEnv('AUTH_SECRET', 'demo-route-auth-secret-0123456789abcd');
  vi.stubEnv('TICKET_SECRET', 'demo-route-ticket-secret-0123456789ab');
  vi.stubEnv('PAYMENT_SIMULATOR_SECRET', 'demo-route-sim-secret-0123456789abcde');
  vi.stubEnv('JOBS_SECRET', 'demo-route-jobs-secret-0123456789abcd');
  vi.stubEnv('SMTP_URL', 'smtp://127.0.0.1:1025');
  vi.stubEnv('MAIL_FROM', 'Royal Racing <noreply@royal-racing.example>');
  vi.stubEnv('DEMO_MODE', enabled ? 'true' : 'false');
}

async function createRealSession(email: string, name: string) {
  registerAuthBackground((work) => {
    void work;
  });
  const auth = getSharedAuth(currentDb, { secret: AUTH_SECRET, siteUrl: SITE_URL });
  const password = 'RealUserPass123!';
  const hdrs = new Headers({ origin: SITE_URL, 'user-agent': 'vitest', 'content-type': 'application/json' });
  const signUpRes = await auth.handler(
    new Request(`${SITE_URL}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify({ email, name, password, locale: 'en' }),
    }),
  );
  if (!signUpRes.ok) throw new Error(`Expected sign-up to succeed, got ${signUpRes.status}`);
  const signUp = (await signUpRes.json()) as { user: { id: string } };
  await currentDb.update(users).set({ emailVerified: true }).where(eq(users.id, signUp.user.id));
  const signInRes = await auth.api.signInEmail({
    asResponse: true,
    body: { email, password },
    headers: hdrs,
  });
  const sessionPair = signInRes.headers
    .getSetCookie()
    .map((header) => header.split(';', 1)[0]!.trim())
    .find(
      (pair) =>
        pair.startsWith('better-auth.session_token=') ||
        pair.startsWith('__Secure-better-auth.session_token='),
    );
  if (!sessionPair) throw new Error('Expected Better Auth session cookie');
  return { userId: signUp.user.id, cookieHeader: sessionPair };
}

beforeEach(async () => {
  currentDb = await createTestDb();
  currentHeaders = new Headers({ 'user-agent': 'vitest', origin: SITE_URL });
  setCookieMock.mockClear();
  redirectMock.mockClear();
  notFoundMock.mockClear();
});

describe('demo page and sign-in action', () => {
  it('calls notFound() on /demo and demoSignInAction when DEMO_MODE is off', async () => {
    stubDemoEnv(false);
    const { default: DemoPage } = await import('./page');
    const { demoSignInAction } = await import('../(account)/_actions/demo-actions');

    await expect(
      DemoPage({
        params: Promise.resolve({ locale: 'en' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NOT_FOUND');

    await expect(
      demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale: 'en', role: 'customer' }),
      ),
    ).rejects.toThrow('NOT_FOUND');

    expect(setCookieMock).not.toHaveBeenCalled();
  });

  it('sets an un-encoded signed session cookie that authenticates after one URI encode', async () => {
    stubDemoEnv(true);
    const { getViewer } = await import('@/modules/identity');
    const { demoSignInAction } = await import('../(account)/_actions/demo-actions');

    await expect(
      demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale: 'ja', role: 'customer', next: 'https://evil.example/phish' }),
      ),
    ).rejects.toThrow('REDIRECT:/ja/season');
    expect(setCookieMock).toHaveBeenCalledTimes(1);
    const [cookieName, cookieValue, opts] = setCookieMock.mock.calls[0]!;
    expect(cookieName).toBe('better-auth.session_token');
    expect(typeof cookieValue).toBe('string');
    expect(String(cookieValue)).not.toContain('%');
    expect(opts).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });

    const viewer = await getViewer(
      currentDb,
      new Headers({ cookie: `${cookieName}=${encodeURIComponent(String(cookieValue))}` }),
      {
        secret: 'demo-route-auth-secret-0123456789abcd',
        siteUrl: 'http://localhost:3220',
      },
    );
    expect(viewer?.isDemo).toBe(true);
    expect(viewer?.role).toBe('customer');

    await expect(
      demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale: 'vi', role: 'admin', next: '//evil.example/x' }),
      ),
    ).rejects.toThrow('REDIRECT:/vi/admin');
  });

});

describe('demo sign-in validation and redirects', () => {
  it('rejects INVALID_ORIGIN and INVALID_ROLE with exact translations in en, ja, and vi', async () => {
    stubDemoEnv(true);
    const { demoSignInAction } = await import('../(account)/_actions/demo-actions');

    for (const locale of ['en', 'ja', 'vi'] as const) {
      const demoErrors = COMMON_MESSAGES[locale].demo.errors;
      currentHeaders = new Headers({ 'user-agent': 'vitest', origin: 'https://evil.example' });
      const badOrigin = await demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale, role: 'customer' }),
      );
      expect(badOrigin).toEqual({
        status: 'error',
        error: 'INVALID_ORIGIN',
        message: demoErrors.INVALID_ORIGIN,
      });

      currentHeaders = new Headers({ 'user-agent': 'vitest', origin: 'http://localhost:3220' });
      const badRole = await demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale, role: 'superuser' }),
      );
      expect(badRole).toEqual({
        status: 'error',
        error: 'INVALID_ROLE',
        message: demoErrors.INVALID_ROLE,
      });
    }
    expect(setCookieMock).not.toHaveBeenCalled();
  });

});

describe('demo sign-in real session confirmation and redirects', () => {
  it('requires explicit confirmation before replacing and revoking a real signed-in session (F1)', async () => {
    stubDemoEnv(true);
    const session = await createRealSession('alice@example.com', 'Alice Real');
    currentHeaders = new Headers({
      'user-agent': 'vitest',
      origin: SITE_URL,
      cookie: session.cookieHeader,
    });

    const viewer = await getViewer(currentDb, currentHeaders, {
      secret: AUTH_SECRET,
      siteUrl: SITE_URL,
    });
    expect(viewer).toMatchObject({ id: session.userId, email: 'alice@example.com', isDemo: false });
    expect(
      await currentDb.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, session.userId)),
    ).toHaveLength(1);

    const { demoSignInAction } = await import('../(account)/_actions/demo-actions');
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const refused = await demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale, role: 'customer' }),
      );
      expect(refused).toEqual({
        status: 'error',
        error: 'CONFIRM_REPLACE_REQUIRED',
        message: COMMON_MESSAGES[locale].demo.errors.CONFIRM_REPLACE_REQUIRED,
      });
    }
    expect(setCookieMock).not.toHaveBeenCalled();
    expect(
      await currentDb.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, session.userId)),
    ).toHaveLength(1);

    await expect(
      demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale: 'en', role: 'customer', confirmReplace: 'yes' }),
      ),
    ).rejects.toThrow('REDIRECT:/season');
    expect(
      await currentDb.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, session.userId)),
    ).toHaveLength(0);
    // Signing the old session out clears its cookies first; the demo session must be set last.
    const cookieCalls = setCookieMock.mock.calls;
    expect(cookieCalls.length).toBeGreaterThan(1);
    expect(String(cookieCalls[0]![1])).toBe('');
    expect(String(cookieCalls.at(-1)![1])).toMatch(/^.{20,}\..{20,}$/);
  });
});

describe('demo sign-in role-compatible redirects', () => {
  it('ignores role-incompatible next targets and falls back to the role default (F11)', async () => {
    stubDemoEnv(true);
    const { demoSignInAction } = await import('../(account)/_actions/demo-actions');

    const cases: Array<[string, string, string]> = [
      ['customer', '/admin', 'REDIRECT:/season'],
      ['customer', '/gate', 'REDIRECT:/season'],
      ['admin', '/checkout/RR23456789', 'REDIRECT:/admin'],
      ['gate', '/admin', 'REDIRECT:/gate'],
      ['admin', '/gate', 'REDIRECT:/gate'],
      ['customer', '/race-days/tokyo-2027-05-30', 'REDIRECT:/race-days/tokyo-2027-05-30'],
    ];

    for (const [role, next, expected] of cases) {
      await expect(
        demoSignInAction(
          { status: 'idle', error: null, message: '' },
          makeForm({ locale: 'en', role, next }),
        ),
        `${role} with next=${next}`,
      ).rejects.toThrow(expected);
    }
  });

  it('keeps a real customer on /demo with DemoRolePicker instead of redirecting to staff pages', async () => {
    stubDemoEnv(true);
    const session = await createRealSession('bea@example.com', 'Bea Real');
    currentHeaders = new Headers({
      'user-agent': 'vitest',
      origin: SITE_URL,
      cookie: session.cookieHeader,
    });
    const { default: DemoPage } = await import('./page');
    const messages = await loadMessages('en');
    const open = (next: string) =>
      DemoPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next }) });

    for (const next of ['/admin', '/ja/gate']) {
      const node = await open(next);
      const html = renderToStaticMarkup(
        createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' }, node),
      );
      expect(html).toContain('name="confirmReplace"');
      expect(html).toContain('name="next"');
      expect(html).toContain(`value="${next}"`);
      expect(html).toContain('Bea Real');
    }
    expect(redirectMock).not.toHaveBeenCalled();
    expect(notFoundMock).not.toHaveBeenCalled();
    await expect(open('/tickets')).rejects.toThrow('REDIRECT:/tickets');
  });
});
