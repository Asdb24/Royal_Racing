import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { raceAlerts, raceDays, users, venues } from '@/db/schema';
import { signAlertUnsubToken } from '@/modules/alerts';

const TEST_SECRET = 'test-auth-secret-0123456789abcdef0123456789abcdef';
const SITE_URL = 'https://royal-racing.example';

let currentDb: Db;
let currentTrustedProxies: string[] = [];

vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return {
    ...actual,
    db: () => currentDb,
  };
});

vi.mock('@/env', () => ({
  env: () => ({
    AUTH_SECRET: TEST_SECRET,
    SITE_URL,
    TRUSTED_PROXIES: currentTrustedProxies,
  }),
  isDemoMode: () => false,
}));

async function seedAlert(db: Db) {
  await db.insert(users).values({
    id: 'u-alert',
    name: 'Alert User',
    email: 'alert@example.com',
    emailVerified: true,
    role: 'customer',
  });
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo',
      nameEn: 'Tokyo',
      nameJa: '東京競馬場',
      country: 'JP',
      region: 'Kanto',
      timezone: 'Asia/Tokyo',
      lat: 35.6632,
      lng: 139.4852,
      surface: ['turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      sourceUrl: 'https://royal-racing.example/venues/tokyo',
    })
    .returning({ id: venues.id });
  const [day] = await db
    .insert(raceDays)
    .values({
      venueId: venue!.id,
      slug: 'tokyo-2027-05-30',
      onDate: '2027-05-30',
      firstRaceAt: new Date('2027-05-30T01:00:00Z'),
      dateStatus: 'confirmed',
      status: 'on_sale',
    })
    .returning({ id: raceDays.id });
  const [alert] = await db
    .insert(raceAlerts)
    .values({
      userId: 'u-alert',
      raceDayId: day!.id,
      notifyOnSale: true,
    })
    .returning({ id: raceAlerts.id });
  return {
    alertId: alert!.id,
    token: signAlertUnsubToken({ alertId: alert!.id, userId: 'u-alert' }, TEST_SECRET),
  };
}

function chunkedRequest(url: string, contentType: string, chunks: Uint8Array[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body,
    duplex: 'half',
  } as RequestInit);
}

describe('POST /api/alerts/unsubscribe valid flows', () => {
  beforeEach(async () => {
    currentDb = await createTestDb();
    currentTrustedProxies = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports RFC 8058 one-click POST with query token and form body', async () => {
    const { alertId, token } = await seedAlert(currentDb);
    const { POST } = await import('./route');
    const res = await POST(
      new Request(`${SITE_URL}/api/alerts/unsubscribe?token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, alertId });
  });

  it('accepts valid JSON and form-urlencoded tokens within the size limit', async () => {
    const { alertId, token } = await seedAlert(currentDb);
    const { POST } = await import('./route');
    const jsonRes = await POST(
      new Request(`${SITE_URL}/api/alerts/unsubscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(jsonRes.status).toBe(200);
    expect(await jsonRes.json()).toEqual({ ok: true, alertId });

    const formRes = await POST(
      new Request(`${SITE_URL}/api/alerts/unsubscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
      }),
    );
    expect(formRes.status).toBe(200);
  });

  it('accepts valid multipart/form-data token within the size limit', async () => {
    const { alertId, token } = await seedAlert(currentDb);
    const { POST } = await import('./route');
    const form = new FormData();
    form.set('token', token);
    const res = await POST(
      new Request(`${SITE_URL}/api/alerts/unsubscribe`, {
        method: 'POST',
        body: form,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, alertId });
  });
});

describe('POST /api/alerts/unsubscribe size limits', () => {
  beforeEach(async () => {
    currentDb = await createTestDb();
    currentTrustedProxies = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 413 for oversized JSON, urlencoded, and multipart bodies', async () => {
    const { POST } = await import('./route');
    const enc = new TextEncoder();

    const bigJson = chunkedRequest(`${SITE_URL}/api/alerts/unsubscribe`, 'application/json', [
      enc.encode('{"token":"'),
      new Uint8Array(16_384).fill(0x61),
      enc.encode('"}'),
    ]);
    expect((await POST(bigJson)).status).toBe(413);

    const bigForm = chunkedRequest(`${SITE_URL}/api/alerts/unsubscribe`, 'application/x-www-form-urlencoded', [
      enc.encode('token='),
      new Uint8Array(16_384).fill(0x61),
    ]);
    expect((await POST(bigForm)).status).toBe(413);

    const boundary = '----rrbound';
    const bigMultipart = chunkedRequest(
      `${SITE_URL}/api/alerts/unsubscribe`,
      `multipart/form-data; boundary=${boundary}`,
      [
        enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="token"\r\n\r\n`),
        new Uint8Array(16_384).fill(0x61),
        enc.encode(`\r\n--${boundary}--\r\n`),
      ],
    );
    expect((await POST(bigMultipart)).status).toBe(413);
  });
});
