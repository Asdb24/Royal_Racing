import { isValidElement } from 'react';
import { createTranslator } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { users } from '@/db/schema';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import enCommon from '../../../../messages/en/common.json';
import jaCommon from '../../../../messages/ja/common.json';
import viCommon from '../../../../messages/vi/common.json';

const COMMON_MESSAGES = { en: enCommon, ja: jaCommon, vi: viCommon } as const;

let currentDb: Db;
let currentHeaders = new Headers({ 'user-agent': 'vitest', origin: 'http://localhost:3220' });
let currentViewer: {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: 'customer' | 'gate' | 'admin';
  locale: 'en' | 'ja' | 'vi';
  isDemo?: boolean;
  demoKind?: 'customer' | 'gate' | 'admin' | null;
} | null = null;
const setCookieMock = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const notFoundMock = vi.fn(() => {
  throw new Error('NOT_FOUND');
});

vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return { ...actual, db: () => currentDb };
});
vi.mock('@/modules/identity', async () => {
  const actual = await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity');
  return {
    ...actual,
    getViewer: vi.fn(async (db, hdrs, opts) => {
      if (hdrs === currentHeaders && currentViewer) return currentViewer;
      return actual.getViewer(db, hdrs, opts);
    }),
  };
});
vi.mock('next/headers', () => ({
  headers: async () => currentHeaders,
  cookies: async () => ({ set: setCookieMock, get: () => (currentViewer ? { value: 'signed-in' } : undefined) }),
}));
vi.mock('next/navigation', () => ({
  redirect: redirectMock,
  notFound: notFoundMock,
}));
vi.mock('@/ui/demo', () => ({ DemoRolePicker: () => null }));
vi.mock('@/ui/page-transition', () => ({ PageTransition: ({ children }: { children: unknown }) => children }));
vi.mock('@/i18n/navigation', () => ({ Link: () => null }));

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

beforeEach(async () => {
  currentDb = await createTestDb();
  currentHeaders = new Headers({ 'user-agent': 'vitest', origin: 'http://localhost:3220' });
  currentViewer = null;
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
  it('requires explicit confirmation before replacing a real signed-in session (F1)', async () => {
    stubDemoEnv(true);
    await currentDb.insert(users).values({
      id: 'real-user-1',
      name: 'Alice Real',
      email: 'alice@example.com',
      emailVerified: true,
      role: 'customer',
      isDemo: false,
    });
    currentViewer = {
      id: 'real-user-1',
      name: 'Alice Real',
      email: 'alice@example.com',
      emailVerified: true,
      role: 'customer',
      locale: 'en',
      isDemo: false,
    };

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

    await expect(
      demoSignInAction(
        { status: 'idle', error: null, message: '' },
        makeForm({ locale: 'en', role: 'customer', confirmReplace: 'yes' }),
      ),
    ).rejects.toThrow('REDIRECT:/season');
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

  it('keeps a real customer on /demo instead of sending them to a staff page that answers not found', async () => {
    stubDemoEnv(true);
    currentViewer = {
      id: 'real-2', name: 'Bea Real', email: 'bea@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false,
    };
    const { default: DemoPage } = await import('./page');
    const open = (next: string) =>
      DemoPage({ params: Promise.resolve({ locale: 'en' }), searchParams: Promise.resolve({ next }) });

    expect(isValidElement(await open('/admin'))).toBe(true);
    expect(isValidElement(await open('/ja/gate'))).toBe(true);
    expect(redirectMock).not.toHaveBeenCalled();
    expect(notFoundMock).not.toHaveBeenCalled();
    await expect(open('/tickets')).rejects.toThrow('REDIRECT:/tickets');
  });
});
