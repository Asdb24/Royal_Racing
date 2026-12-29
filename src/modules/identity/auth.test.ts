import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, seatClaims, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import type { MailMessage } from '@/modules/mail';
import { createAuth } from './auth';
import { getViewer } from './runtime';

const TEST_SECRET = 'test-auth-secret-minimum-32-characters!!';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

interface TestHarness {
  db: Db;
  mails: MailMessage[];
  pending: Promise<void>[];
  auth: ReturnType<typeof createAuth>;
  flush(): Promise<void>;
  post(path: string, body: Record<string, unknown>, headers?: HeadersInit): Promise<Response>;
  verifyUrl(email: string): string;
  resetUrl(email: string): string;
}

async function createHarness(): Promise<TestHarness> {
  const db = await createTestDb();
  const mails: MailMessage[] = [];
  const pending: Promise<void>[] = [];
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    siteUrl: SITE_URL,
    mailer: {
      async send(mail) {
        mails.push(mail);
      },
    },
    background: (work) => {
      pending.push(work);
    },
  });

  const flush = async () => {
    while (pending.length > 0) {
      const work = pending.splice(0, pending.length);
      await Promise.all(work);
    }
  };

  const post = (path: string, body: Record<string, unknown>, headers?: HeadersInit) => {
    const merged = new Headers(headers);
    if (!merged.has('content-type')) {
      merged.set('content-type', 'application/json');
    }
    return auth.handler(
      new Request(`${SITE_URL}/api/auth${path}`, {
        method: 'POST',
        headers: merged,
        body: JSON.stringify(body),
      }),
    );
  };

  const extractUrl = (email: string, marker: string) => {
    const mail = [...mails].reverse().find((m) => m.to.toLowerCase() === email.toLowerCase());
    if (!mail) throw new Error(`No mail found for ${email}`);
    const match = mail.text.match(new RegExp(`https?://[^\\s]*${marker}[^\\s]*`));
    if (!match) throw new Error(`No URL containing ${marker} in mail to ${email}`);
    return match[0];
  };

  return {
    db,
    mails,
    pending,
    auth,
    flush,
    post,
    verifyUrl: (email) => extractUrl(email, 'verify-email'),
    resetUrl: (email) => extractUrl(email, 'reset-password'),
  };
}

function cookieHeader(res: Response): Headers {
  const raw = res.headers.getSetCookie?.() ?? [];
  const cookie = raw.map((entry) => entry.split(';')[0]).join('; ');
  return new Headers({ cookie });
}

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return Object.fromEntries(entries.map(([k, v]) => [k, shape(v)]));
  }
  return typeof value;
}

describe('identity registration and role protection', () => {
  let h: TestHarness;

  beforeEach(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h?.flush();
  });

  it('không cho tự gán quyền', async () => {
    const res = await h.post('/sign-up/email', {
      name: 'Alice',
      email: 'a@example.com',
      password: PASSWORD,
      role: 'admin',
      locale: 'en',
    });
    expect(res.status).toBe(200);
    await h.flush();

    const [user] = await h.db.select().from(users).where(eq(users.email, 'a@example.com'));
    expect(user?.role).toBe('customer');
  });

  it('chưa xác minh thì chưa đăng nhập được', async () => {
    await h.post('/sign-up/email', {
      name: 'Alice',
      email: 'a@example.com',
      password: PASSWORD,
    });
    await h.flush();

    const res = await h.post('/sign-in/email', {
      email: 'a@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('EMAIL_NOT_VERIFIED');
  });
});

describe('identity duplicate registration', () => {
  it('email có rồi: trả lời giống hệt email mới, không gửi thư xác minh lại mà gửi thư báo trùng', async () => {
    const h = await createHarness();
    await h.post('/sign-up/email', {
      name: 'Alice',
      email: 'a@example.com',
      password: PASSWORD,
    });
    await h.flush();

    const freshRes = await h.post('/sign-up/email', {
      name: 'Moi',
      email: 'moi@example.com',
      password: PASSWORD,
    });
    const againRes = await h.post('/sign-up/email', {
      name: 'Alice Again',
      email: 'A@example.com',
      password: PASSWORD,
    });
    await h.flush();

    expect(againRes.status).toBe(freshRes.status);
    expect(shape(await againRes.json())).toEqual(shape(await freshRes.json()));
    const aliceMails = h.mails.filter((m) => m.to.toLowerCase() === 'a@example.com');
    expect(aliceMails).toHaveLength(2);
    expect(aliceMails[0]?.text).toContain('verify-email');
    expect(aliceMails[1]?.text).not.toContain('verify-email');
    expect(aliceMails[1]?.text).toContain('/sign-in');
    expect(aliceMails[1]?.text).toContain('/forgot');
    expect(aliceMails[1]?.text).toContain('DEMO');
  });
});

describe('identity password reset', () => {
  it('quên mật khẩu không lộ email', async () => {
    const h = await createHarness();
    await h.post('/sign-up/email', { name: 'Alice', email: 'a@example.com', password: PASSWORD });
    await h.flush();

    const existing = await h.post('/request-password-reset', {
      email: 'a@example.com',
      redirectTo: `${SITE_URL}/reset`,
    });
    const missing = await h.post('/request-password-reset', {
      email: 'khong-co@example.com',
      redirectTo: `${SITE_URL}/reset`,
    });
    await h.flush();

    expect(existing.status).toBe(missing.status);
    expect(await existing.json()).toEqual(await missing.json());
  });

  it('đổi mật khẩu thì các phiên cũ hết hiệu lực', async () => {
    const h = await createHarness();
    await h.post('/sign-up/email', { name: 'Alice', email: 'a@example.com', password: PASSWORD });
    await h.flush();
    await h.auth.handler(new Request(h.verifyUrl('a@example.com')));

    const signInRes = await h.post('/sign-in/email', {
      email: 'a@example.com',
      password: PASSWORD,
    });
    const oldCookie = cookieHeader(signInRes);
    expect(await getViewer(h.db, oldCookie, { secret: TEST_SECRET, siteUrl: SITE_URL })).not.toBeNull();

    await h.post('/request-password-reset', {
      email: 'a@example.com',
      redirectTo: `${SITE_URL}/reset`,
    });
    await h.flush();
    const token = new URL(h.resetUrl('a@example.com')).pathname.split('/').pop()!;
    const resetRes = await h.post('/reset-password', { newPassword: 'new-strong-password-456', token });
    expect(resetRes.status).toBe(200);

    expect(await getViewer(h.db, oldCookie, { secret: TEST_SECRET, siteUrl: SITE_URL })).toBeNull();
  });
});

describe('identity rate limit and deletion', () => {

  it('sai mật khẩu quá 5 lần trong một phút bị chặn, kể cả khi đổi x-forwarded-for, không chặn người khác', async () => {
    const h = await createHarness();
    await h.post('/sign-up/email', { name: 'Alice', email: 'a@example.com', password: PASSWORD });
    await h.post('/sign-up/email', { name: 'Bob', email: 'b@example.com', password: PASSWORD });
    await h.flush();
    await h.auth.handler(new Request(h.verifyUrl('b@example.com')));

    for (let i = 1; i <= 5; i++) {
      await h.post(
        '/sign-in/email',
        { email: 'a@example.com', password: 'wrong-password-123' },
        { 'x-forwarded-for': `203.0.113.${i}` },
      );
    }
    const sixth = await h.post(
      '/sign-in/email',
      { email: 'a@example.com', password: 'wrong-password-123' },
      { 'x-forwarded-for': '203.0.113.99' },
    );
    expect(sixth.status).toBe(429);

    const bobRes = await h.post('/sign-in/email', { email: 'b@example.com', password: PASSWORD });
    expect(bobRes.status).toBe(200);
  });

  it('từ chối locale không hợp lệ khi đăng ký', async () => {
    const h = await createHarness();
    const res = await h.post('/sign-up/email', {
      name: 'Alice',
      email: 'bad-locale@example.com',
      password: PASSWORD,
      locale: 'fr',
    });
    expect(res.status).toBe(400);
  });

  it('nhả ghế đang giữ bằng trigger DB khi xoá tài khoản', async () => {
    const h = await createHarness();
    const [venue] = await h.db.insert(venues).values({ slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo' }).returning();
    const [stand] = await h.db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 20, covered: true, trackView: 'finish' }).returning();
    const [seat] = await h.db.insert(seats).values({ standId: stand!.id, block: 1, row: 'E', number: 8, type: 'standard' }).returning();
    const [day] = await h.db.insert(raceDays).values({ slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: new Date(Date.now() + 86_400_000), status: 'on_sale', dateStatus: 'confirmed' }).returning();
    await h.db.insert(raceDayStands).values({ raceDayId: day!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 30000, currency: 'JPY' });

    await h.post('/sign-up/email', { name: 'Alice', email: 'a@example.com', password: PASSWORD });
    await h.flush();
    const verifyRes = await h.auth.handler(new Request(h.verifyUrl('a@example.com')));
    const [user] = await h.db.select().from(users).where(eq(users.email, 'a@example.com'));
    expect((await holdSeats(h.db, { userId: user!.id, raceDayId: day!.id, seatIds: [seat!.id], locale: 'en' })).ok).toBe(true);

    const delRes = await h.post('/delete-user', { password: PASSWORD }, cookieHeader(verifyRes));
    expect(delRes.status).toBe(200);
    expect(await h.db.select().from(seatClaims)).toHaveLength(0);
  });
});
