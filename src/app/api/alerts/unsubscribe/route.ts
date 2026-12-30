import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { unsubscribeByToken } from '@/modules/alerts';
import { consumeIpQuota } from '@/modules/identity';

export const dynamic = 'force-dynamic';

const UNSUB_RATE_WINDOW_MS = 60_000;
const UNSUB_RATE_MAX = 30;
const NO_STORE = { 'Cache-Control': 'private, no-store, must-revalidate' };

async function extractToken(request: Request): Promise<string | null> {
  const urlToken = new URL(request.url).searchParams.get('token')?.trim();
  if (urlToken) return urlToken;

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (contentType.includes('application/json')) {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    return typeof body?.token === 'string' && body.token.trim() ? body.token.trim() : null;
  }
  if (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  ) {
    const form = await request.formData().catch(() => null);
    const raw = form?.get('token');
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }
  return null;
}

export async function POST(request: Request): Promise<NextResponse> {
  const database = db();
  const config = env();
  const trustedProxies = config.TRUSTED_PROXIES;

  const count = await consumeIpQuota(
    database,
    'alerts-unsub',
    request.headers.get('x-forwarded-for'),
    trustedProxies,
    UNSUB_RATE_WINDOW_MS,
  );
  if (count !== null && count > UNSUB_RATE_MAX) {
    return NextResponse.json({ error: 'TOO_MANY_REQUESTS' }, { status: 429, headers: NO_STORE });
  }

  const token = await extractToken(request);
  if (!token) {
    return NextResponse.json({ error: 'INVALID_TOKEN' }, { status: 400, headers: NO_STORE });
  }

  const result = await unsubscribeByToken(database, token, config.AUTH_SECRET);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, alertId: result.value.alertId }, { status: 200, headers: NO_STORE });
}
