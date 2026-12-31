import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { readBodyBytesWithLimit, readBodyWithLimit } from '@/lib/read-body';
import { unsubscribeByToken } from '@/modules/alerts';
import { consumeIpQuota } from '@/modules/identity';

export const dynamic = 'force-dynamic';

const UNSUB_RATE_WINDOW_MS = 60_000;
const UNSUB_RATE_MAX = 30;
const UNSUB_MAX_BODY_BYTES = 8_192;
const NO_STORE = { 'Cache-Control': 'private, no-store, must-revalidate' };

type TokenResult =
  | { ok: true; token: string | null }
  | { ok: false; error: 'PAYLOAD_TOO_LARGE' };

async function extractToken(request: Request): Promise<TokenResult> {
  const urlToken = new URL(request.url).searchParams.get('token')?.trim();
  if (urlToken) return { ok: true, token: urlToken };

  const rawContentType = request.headers.get('content-type') ?? '';
  const contentType = rawContentType.toLowerCase();
  if (contentType.includes('application/json')) {
    const raw = await readBodyWithLimit(request, UNSUB_MAX_BODY_BYTES);
    if (raw === null) return { ok: false, error: 'PAYLOAD_TOO_LARGE' };
    try {
      const body = JSON.parse(raw) as { token?: unknown } | null;
      return { ok: true, token: typeof body?.token === 'string' && body.token.trim() ? body.token.trim() : null };
    } catch {
      return { ok: true, token: null };
    }
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const raw = await readBodyWithLimit(request, UNSUB_MAX_BODY_BYTES);
    if (raw === null) return { ok: false, error: 'PAYLOAD_TOO_LARGE' };
    const value = new URLSearchParams(raw).get('token')?.trim();
    return { ok: true, token: value || null };
  }
  if (contentType.includes('multipart/form-data')) {
    const bytes = await readBodyBytesWithLimit(request, UNSUB_MAX_BODY_BYTES);
    if (bytes === null) return { ok: false, error: 'PAYLOAD_TOO_LARGE' };
    const form = await new Response(Buffer.from(bytes), {
      headers: { 'content-type': rawContentType },
    }).formData().catch(() => null);
    const raw = form?.get('token');
    return { ok: true, token: typeof raw === 'string' && raw.trim() ? raw.trim() : null };
  }
  return { ok: true, token: null };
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

  const extracted = await extractToken(request);
  if (!extracted.ok) {
    return NextResponse.json({ error: extracted.error }, { status: 413, headers: NO_STORE });
  }
  if (!extracted.token) {
    return NextResponse.json({ error: 'INVALID_TOKEN' }, { status: 400, headers: NO_STORE });
  }

  const result = await unsubscribeByToken(database, extracted.token, config.AUTH_SECRET);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, alertId: result.value.alertId }, { status: 200, headers: NO_STORE });
}
