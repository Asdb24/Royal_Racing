import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import { users } from '@/db/schema';
import { duplicateSignUpMail, type MailMessage } from '@/modules/mail';
import { createAuth } from './auth';
import {
  DUPLICATE_NOTICE_MAX,
  equalizePasswordTiming,
  handleDuplicateSignUp,
} from './duplicate-signup';

const TEST_SECRET = 'dup-signup-test-secret-0123456789abcd';
const SITE_URL = 'https://royal-racing.example';
const PASSWORD = 'strong-password-123';

describe('A-3 Better Auth sign-in/email unverified behavior', () => {
  it('returns 401 INVALID_EMAIL_OR_PASSWORD for wrong password even when user is unverified', async () => {
    const db = await createTestDb();
    const pending: Promise<void>[] = [];
    const auth = createAuth({
      db,
      secret: TEST_SECRET,
      siteUrl: SITE_URL,
      mailer: { async send() {} },
      background: (work) => {
        pending.push(work);
      },
    });
    const post = (path: string, body: Record<string, unknown>) =>
      auth.handler(
        new Request(`${SITE_URL}/api/auth${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );

    expect(
      (await post('/sign-up/email', { name: 'Unv', email: 'unv@example.com', password: PASSWORD }))
        .status,
    ).toBe(200);
    await Promise.all(pending);

    const wrongPw = await post('/sign-in/email', {
      email: 'unv@example.com',
      password: 'wrong-password-999',
    });
    expect(wrongPw.status).toBe(401);
    expect(((await wrongPw.json()) as { code?: string }).code).toBe('INVALID_EMAIL_OR_PASSWORD');

    const rightPw = await post('/sign-in/email', {
      email: 'unv@example.com',
      password: PASSWORD,
    });
    expect(rightPw.status).toBe(403);
    expect(((await rightPw.json()) as { code?: string }).code).toBe('EMAIL_NOT_VERIFIED');
  });
});

describe('A-3 duplicateSignUpMail template', () => {
  it.each(['en', 'ja', 'vi'] as const)(
    'renders localized %s copy with DEMO notice, no em/en dashes, escaped HTML, and CRLF-stripped name',
    (locale) => {
      const mail = duplicateSignUpMail(locale, {
        name: 'A\r\n<script>alert(1)</script>',
        signInUrl: `${SITE_URL}/sign-in?a=1&b="2"`,
        resetUrl: `${SITE_URL}/forgot?c=3&d='4'`,
      });
      expect(mail.subject).not.toMatch(/[\r\n—–]/);
      expect(mail.text).not.toMatch(/[—–]/);
      expect(mail.html).not.toMatch(/[—–]/);
      expect(mail.text).toContain('DEMO');
      expect(mail.html).toContain('DEMO');
      expect(mail.html).not.toContain('<script>');
      expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(mail.html).toContain('&amp;b=&quot;2&quot;');
      expect(mail.text).not.toContain('\r');
    },
  );
});

describe('A-3 handleDuplicateSignUp', () => {
  it.each([
    ['en', '/sign-in', '/forgot'],
    ['ja', '/ja/sign-in', '/ja/forgot'],
    ['vi', '/vi/sign-in', '/vi/forgot'],
  ] as const)(
    'sends notice email in owner stored locale (%s) and rate-limits spam',
    async (locale, signInPath, resetPath) => {
      const db = await createTestDb();
      await db.insert(users).values({
        id: `u-${locale}`,
        name: 'Owner Name',
        email: `owner-${locale}@example.com`,
        emailVerified: true,
        locale,
      });

      const mails: MailMessage[] = [];
      const pending: Promise<void>[] = [];
      const deps = {
        mailer: {
          async send(mail: MailMessage) {
            mails.push(mail);
          },
        },
        background: (work: Promise<void>) => {
          pending.push(work);
        },
      };

      for (let i = 0; i < DUPLICATE_NOTICE_MAX + 2; i++) {
        await handleDuplicateSignUp(db, deps, {
          email: `OWNER-${locale}@example.com`,
          password: PASSWORD,
          siteUrl: SITE_URL,
        });
      }
      await Promise.all(pending);

      expect(mails).toHaveLength(DUPLICATE_NOTICE_MAX);
      expect(mails[0]?.to).toBe(`owner-${locale}@example.com`);
      expect(mails[0]?.text).toContain(`${SITE_URL}${signInPath}`);
      expect(mails[0]?.text).toContain(`${SITE_URL}${resetPath}`);
      expect(mails[0]?.text).toContain('DEMO');
    },
    20_000,
  );
});

describe('A-3 equalizePasswordTiming', () => {
  it('keeps median timing of equalizePasswordTiming comparable to Better Auth password hashing', async () => {
    const db = await createTestDb();
    const auth = createAuth({
      db,
      secret: TEST_SECRET,
      siteUrl: SITE_URL,
      mailer: { async send() {} },
      background: () => {},
    });
    const ctx = await auth.$context;
    const eqTimes: number[] = [];
    const baTimes: number[] = [];
    const iterations = 5;

    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      await equalizePasswordTiming(`${PASSWORD}-${i}`);
      eqTimes.push(performance.now() - t0);

      const t1 = performance.now();
      await ctx.password.hash(`${PASSWORD}-${i}`);
      baTimes.push(performance.now() - t1);
    }

    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const eqMed = median(eqTimes);
    const baMed = median(baTimes);
    const ratio = Math.max(eqMed, baMed) / Math.max(Math.min(eqMed, baMed), 0.1);
    expect(ratio).toBeLessThan(5);
  }, 20_000);
});

describe('A-3 Better Auth onExistingUserSignUp end-to-end', () => {
  it.each([
    ['en', 'vi', '/sign-in', '/forgot'],
    ['ja', 'en', '/ja/sign-in', '/ja/forgot'],
    ['vi', 'ja', '/vi/sign-in', '/vi/forgot'],
  ] as const)(
    'sends localized duplicate notice for %s owner (ignoring requester %s locale) and caps at DUPLICATE_NOTICE_MAX',
    async (ownerLocale, requesterLocale, signInPath, resetPath) => {
      const db = await createTestDb();
      const mails: MailMessage[] = [];
      const pending: Promise<void>[] = [];
      const auth = createAuth({
        db,
        secret: TEST_SECRET,
        siteUrl: SITE_URL,
        mailer: { async send(mail) { mails.push(mail); } },
        background: (work) => { pending.push(work); },
      });
      const post = (body: Record<string, unknown>) =>
        auth.handler(
          new Request(`${SITE_URL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
        );
      const email = `e2e-${ownerLocale}@example.com`;
      expect((await post({ name: 'Owner', email, password: PASSWORD, locale: ownerLocale })).status).toBe(200);
      await Promise.all(pending.splice(0));

      for (let i = 0; i < DUPLICATE_NOTICE_MAX + 2; i++) {
        const res = await post({
          name: `Other ${i}`,
          email: email.toUpperCase(),
          password: PASSWORD,
          locale: requesterLocale,
        });
        expect(res.status, `dup attempt ${i + 1}`).toBe(200);
      }
      await Promise.all(pending.splice(0));

      const verifyMails = mails.filter((m) => m.text.includes('verify-email'));
      const dupMails = mails.filter((m) => !m.text.includes('verify-email'));
      expect(verifyMails).toHaveLength(1);
      expect(dupMails).toHaveLength(DUPLICATE_NOTICE_MAX);
      expect(dupMails[0]?.to.toLowerCase()).toBe(email);
      expect(dupMails[0]?.text).toContain(`${SITE_URL}${signInPath}`);
      expect(dupMails[0]?.text).toContain(`${SITE_URL}${resetPath}`);
      expect(dupMails[0]?.text).toContain('DEMO');
    },
    20_000,
  );
});
